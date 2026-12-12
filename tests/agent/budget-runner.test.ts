import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUDGET_PRESETS } from '@/lib/agent/budget';
import { RunBudgetRunner } from '@/lib/agent/budget-runner';

/** runner() 默认用快速档；测试里的「到上限」都跟着预设走，避免改档位又改测试。 */
const FAST_CALLS = BUDGET_PRESETS.fast.maxCalls;

function runner(overrides: Partial<ConstructorParameters<typeof RunBudgetRunner>[0]> = {}) {
  let clock = 1_000;
  const value = new RunBudgetRunner({
    preset: 'fast',
    contextWindow: 128_000,
    now: () => clock,
    ...overrides,
  });
  return {
    value,
    advance(ms: number) {
      clock += ms;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('工具调用前的预算拦截', () => {
  it('放行时计数，到上限时拦截并给出理由', () => {
    const { value } = runner();
    for (let index = 0; index < FAST_CALLS; index += 1) {
      expect(value.guardCall()).toBeNull();
    }
    expect(value.current.calls).toBe(FAST_CALLS);

    const blocked = value.guardCall();
    expect(blocked?.terminate).toBe(false);
    expect(blocked?.text).toContain('工具调用');
    expect(value.result().reason).toBe('budget_exceeded');
    expect(value.result().detail).toBe('calls');
  });

  it('连续两次被拦才终止，给模型一次收尾机会', () => {
    const { value } = runner();
    value.current.calls = FAST_CALLS;
    expect(value.guardCall()?.terminate).toBe(false);
    expect(value.guardCall()?.terminate).toBe(true);
  });

  it('拦截时返回具体维度，诊断包才能归因', () => {
    const callLimit = runner();
    callLimit.value.current.calls = FAST_CALLS;
    expect(callLimit.value.guardCall()?.detail).toBe('calls');

    const tokenLimit = runner();
    tokenLimit.value.recordUsage({ totalTokens: 300_000 });
    expect(tokenLimit.value.guardCall()?.detail).toBe('tokens');
  });

  it('token 超限也能拦，且计数不再增加', () => {
    const { value } = runner();
    value.recordUsage({ input: 1_000, output: 500, totalTokens: 300_000 });
    expect(value.guardCall()?.text).toContain('token');
    expect(value.current.calls).toBe(0);
  });

  it('上下文接近窗口时第一次就终止，避免再发一次请求', () => {
    const { value } = runner({ contextWindow: 8_000 });
    value.current.lastInputTokens = 7_800;
    const blocked = value.guardCall();
    expect(blocked?.terminate).toBe(true);
    expect(value.result()).toMatchObject({ detail: 'context' });
  });
});

describe('软着陆', () => {
  it('到 80% 只提示一次', () => {
    const { value } = runner();
    value.current.calls = 13; // 13/16 ≈ 81%
    const first = value.takeSoftNote();
    expect(first).toContain(`13/${FAST_CALLS}`);
    expect(value.takeSoftNote()).toBeNull();
    expect(value.current.softWarned).toBe(true);
  });

  it('未到 80% 不提示', () => {
    const { value } = runner();
    value.current.calls = 12; // 12/16 = 75%
    expect(value.takeSoftNote()).toBeNull();
  });

  it('已经因预算停下后不再提示', () => {
    const { value } = runner();
    value.current.calls = FAST_CALLS;
    value.guardCall();
    expect(value.takeSoftNote()).toBeNull();
  });
});

describe('时间与暂停', () => {
  it('等用户回答的时间不计入预算', () => {
    const { value, advance } = runner();
    advance(20_000);
    value.pause();
    advance(60_000);
    expect(value.snapshot().elapsedMs).toBe(20_000);

    value.resume();
    advance(10_000);
    expect(value.snapshot().elapsedMs).toBe(30_000);
  });

  it('到时间上限时结束本轮', () => {
    const { value, advance } = runner();
    expect(value.shouldEndTurn()).toBe(false);
    advance(90_000);
    expect(value.shouldEndTurn()).toBe(true);
    expect(value.result()).toMatchObject({ reason: 'budget_exceeded', detail: 'time' });
  });

  it('定时器到点回调 onTimeout，用于 abort 正在跑的工具', () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const value = new RunBudgetRunner({
      preset: 'fast',
      contextWindow: 128_000,
      onTimeout,
    });
    value.begin();
    vi.advanceTimersByTime(91_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(value.result()).toMatchObject({ detail: 'time' });
    value.end();
  });
});

describe('终止原因', () => {
  it('默认完成', () => {
    const { value } = runner();
    expect(value.result().reason).toBe('completed');
  });

  it('用户中止优先于完成', () => {
    const { value } = runner();
    value.markAborted();
    expect(value.result().reason).toBe('aborted');
  });

  it('运行失败标记为 error', () => {
    const { value } = runner();
    value.markFailed();
    expect(value.result().reason).toBe('error');
  });

  it('预算停下后，后到的中止或失败不覆盖预算原因', () => {
    const { value } = runner();
    value.current.calls = FAST_CALLS;
    value.guardCall();
    value.markAborted();
    value.markFailed();
    expect(value.result().reason).toBe('budget_exceeded');
  });

  it('结果里带上调用数、token、缓存和耗时', () => {
    const { value, advance } = runner();
    value.current.calls = 3;
    value.recordUsage({ input: 2_000, output: 500, cacheRead: 7_500, totalTokens: 10_000 });
    advance(5_000);
    expect(value.result()).toMatchObject({
      calls: 3,
      tokens: 10_000,
      cacheRead: 7_500,
      elapsedMs: 5_000,
    });
  });

  it('标记卡住后 stopReason 是 stuck，且不会被随后的 abort 覆盖', () => {
    const { value } = runner();
    value.markStuck();
    value.markAborted();
    expect(value.result().reason).toBe('stuck');
  });
});
