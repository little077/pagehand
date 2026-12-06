import { describe, expect, it } from 'vitest';
import {
  activeElapsed,
  BUDGET_PRESET_OPTIONS,
  BUDGET_PRESETS,
  budgetStopMessage,
  budgetUsageRatio,
  createRunBudget,
  DEFAULT_BUDGET_PRESET,
  formatTokenCount,
  HARD_LIMITS,
  judge,
  judgeBudget,
  judgeContext,
  normalizeContextWindow,
  pauseBudget,
  recordUsage,
  resolveBudgetLimits,
  resumeBudget,
  snapshotBudget,
  softLandingNote,
  usageTotals,
} from '@/lib/agent/budget';

function budget(overrides: Partial<Parameters<typeof createRunBudget>[0]> = {}) {
  return createRunBudget({ contextWindow: 128_000, at: 1_000, ...overrides });
}

describe('预算档位', () => {
  it('默认使用标准档，非法值也回落标准档', () => {
    expect(resolveBudgetLimits(undefined)).toEqual(BUDGET_PRESETS.standard);
    expect(resolveBudgetLimits('turbo')).toEqual(BUDGET_PRESETS.standard);
    expect(DEFAULT_BUDGET_PRESET).toBe('standard');
  });

  it('三档都低于硬上限', () => {
    for (const limits of Object.values(BUDGET_PRESETS)) {
      expect(limits.maxCalls).toBeLessThanOrEqual(HARD_LIMITS.maxCalls);
      expect(limits.maxTokens).toBeLessThanOrEqual(HARD_LIMITS.maxTokens);
      expect(limits.maxMs).toBeLessThanOrEqual(HARD_LIMITS.maxMs);
    }
  });

  it('三档的调用数和 token 自洽，token 不会永远先触发', () => {
    // 每次调用的成本来自 06 实测：快速档任务短、上下文小；
    // 标准/深度跑同一条长任务，上下文会堆到 2 万以上。
    const measuredPerCall = { fast: 18_600, standard: 22_000, deep: 22_000 };
    for (const preset of ['fast', 'standard', 'deep'] as const) {
      expect(BUDGET_PRESETS[preset].maxCalls * measuredPerCall[preset]).toBeLessThanOrEqual(
        BUDGET_PRESETS[preset].maxTokens,
      );
    }

    expect(BUDGET_PRESETS.fast.maxCalls).toBe(16);
    expect(BUDGET_PRESETS.standard.maxCalls).toBe(32);
    expect(BUDGET_PRESETS.deep.maxCalls).toBe(64);
  });

  it('设置页的档位文案跟着上限走', () => {
    for (const option of BUDGET_PRESET_OPTIONS) {
      expect(option.hint.startsWith(`${BUDGET_PRESETS[option.value].maxCalls} 步`)).toBe(true);
    }
  });

  it('创建预算时保留档位与窗口，非法窗口回落 128k', () => {
    const fast = createRunBudget({ preset: 'fast', contextWindow: 32_000, at: 1_000 });
    expect(fast.preset).toBe('fast');
    expect(fast.maxCalls).toBe(16);
    expect(fast.contextWindow).toBe(32_000);

    expect(createRunBudget({ contextWindow: 10, at: 1_000 }).contextWindow).toBe(128_000);
    expect(createRunBudget({ contextWindow: Number.NaN, at: 1_000 }).contextWindow).toBe(128_000);
  });

  it('上下文窗口只接受合法整数', () => {
    expect(normalizeContextWindow(32_000.4)).toBe(32_000);
    expect(normalizeContextWindow(8_000)).toBe(8_000);
    expect(normalizeContextWindow(2_000_000)).toBe(2_000_000);
    expect(normalizeContextWindow(7_999)).toBeNull();
    expect(normalizeContextWindow(2_000_001)).toBeNull();
    expect(normalizeContextWindow('32000')).toBeNull();
  });
});

describe('用量口径', () => {
  it('totalTokens 缺失时按四项相加', () => {
    expect(usageTotals({ input: 10, output: 5, cacheRead: 100, cacheWrite: 2 })).toEqual({
      input: 10,
      output: 5,
      cacheRead: 100,
      cacheWrite: 2,
      total: 117,
    });
  });

  it('累计包含缓存命中，同时单独记录缓存', () => {
    const run = budget();
    recordUsage(run, { input: 1_000, output: 200, cacheRead: 9_000, totalTokens: 10_200 });
    recordUsage(run, { input: 500, output: 100, cacheRead: 4_500, totalTokens: 5_100 });

    expect(run.tokens).toBe(15_300);
    expect(run.cacheRead).toBe(13_500);
    // 上一次请求的输入 = input + cacheRead + cacheWrite
    expect(run.lastInputTokens).toBe(5_000);
  });
});

describe('绝对预算判定', () => {
  it('刚好到调用上限就算停，不是到下一轮才停', () => {
    const run = budget({ preset: 'fast' });
    run.calls = 12;
    expect(judgeBudget(run, 1_000).kind).toBe('ok');

    run.calls = 16;
    expect(judgeBudget(run, 1_000)).toEqual({
      kind: 'stop',
      reason: 'budget_exceeded',
      detail: 'calls',
    });
  });

  it('token 到上限即停', () => {
    const run = budget();
    run.tokens = run.maxTokens;
    expect(judgeBudget(run, 1_000)).toMatchObject({ kind: 'stop', detail: 'tokens' });
  });

  it('80% 触发一次软着陆，之后不再重复提示', () => {
    const run = budget();
    run.calls = 26; // 26/32 ≈ 81%
    expect(judgeBudget(run, 1_000)).toEqual({ kind: 'soft' });

    run.softWarned = true;
    expect(judgeBudget(run, 1_000)).toEqual({ kind: 'ok' });
  });

  it('79% 不提示，避免过早打断', () => {
    const run = budget();
    run.calls = 25; // 25/32 ≈ 78%
    expect(judgeBudget(run, 1_000).kind).toBe('ok');
  });

  it('用户等待时间不计入时长', () => {
    const run = budget({ preset: 'fast' });
    pauseBudget(run, 10_000);
    expect(activeElapsed(run, 100_000)).toBe(9_000); // 1s 运行 + 89s 暂停
    resumeBudget(run, 100_000);
    expect(activeElapsed(run, 100_000)).toBe(9_000);
    expect(activeElapsed(run, 120_000)).toBe(29_000);
    expect(judgeBudget(run, 120_000).kind).toBe('ok');
  });

  it('有效时长到上限即停', () => {
    const run = budget({ preset: 'fast' });
    expect(judgeBudget(run, 1_000 + 90_000)).toMatchObject({ kind: 'stop', detail: 'time' });
  });

  it('进度取三维最大值', () => {
    const run = budget();
    run.calls = 8; // 8/32 = 25%
    run.tokens = 40_000; // 5%
    expect(budgetUsageRatio(run, 1_000)).toBeCloseTo(0.25);
  });
});

describe('上下文判定', () => {
  it('按窗口比例判，而不是绝对 token 数', () => {
    const run = budget({ contextWindow: 32_000 });
    run.lastInputTokens = 25_600; // 80%
    expect(judgeContext(run)).toEqual({ kind: 'soft' });

    run.lastInputTokens = 30_400; // 95%
    expect(judgeContext(run)).toMatchObject({ kind: 'stop', detail: 'context' });
  });

  it('同样的 token 在 128k 窗口上仍然宽松', () => {
    const run = budget({ contextWindow: 128_000 });
    run.lastInputTokens = 30_400;
    expect(judgeContext(run).kind).toBe('ok');
  });

  it('可以传入预估输入，避免等下一次请求才发现装不下', () => {
    const run = budget({ contextWindow: 32_000 });
    run.lastInputTokens = 10_000;
    expect(judgeContext(run, 31_000)).toMatchObject({ kind: 'stop', detail: 'context' });
  });

  it('窗口缺失时不做上下文判定', () => {
    const run = budget();
    run.contextWindow = 0;
    run.lastInputTokens = 1_000_000;
    expect(judgeContext(run).kind).toBe('ok');
  });

  it('judge 先判绝对预算，再判上下文', () => {
    const run = budget({ contextWindow: 8_000 });
    run.calls = run.maxCalls;
    run.lastInputTokens = 8_000;
    expect(judge(run, 1_000)).toMatchObject({ detail: 'calls' });
  });
});

describe('快照与文案', () => {
  it('快照包含档位和三维用量', () => {
    const run = budget();
    run.calls = 3;
    run.tokens = 12_000;
    run.cacheRead = 10_000;
    run.lastInputTokens = 64_000;
    const snapshot = snapshotBudget(run, 5_000);
    expect(snapshot).toMatchObject({
      preset: 'standard',
      calls: 3,
      tokens: 12_000,
      cacheRead: 10_000,
      contextRatio: 0.5,
      elapsedMs: 4_000,
      soft: false,
    });
  });

  it('软着陆提示写清步数和 token', () => {
    const run = budget();
    run.calls = 26;
    run.tokens = 650_000;
    expect(softLandingNote(run)).toContain('26/32');
    expect(softLandingNote(run)).toContain('65.0 万');
    expect(softLandingNote(run)).toContain('收尾');
  });

  it('上下文接近窗口时，软着陆提示带上占比', () => {
    const run = budget({ contextWindow: 32_000 });
    run.calls = 26;
    run.lastInputTokens = 26_000;
    expect(softLandingNote(run)).toContain('上下文已占窗口的 81%');
  });

  it('每种停止原因给模型不同文案', () => {
    const run = budget();
    expect(budgetStopMessage('calls', run)).toContain('工具调用');
    expect(budgetStopMessage('tokens', run)).toContain('token');
    expect(budgetStopMessage('time', run)).toContain('秒');
    expect(budgetStopMessage('context', run)).toContain('上下文');
  });

  it('token 显示按万/亿缩写', () => {
    expect(formatTokenCount(9_999)).toBe('9999');
    expect(formatTokenCount(15_911)).toBe('1.6 万');
    expect(formatTokenCount(1_000_000)).toBe('100.0 万');
  });
});
