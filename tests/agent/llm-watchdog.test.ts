import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  judgeLlmCall,
  LLM_CALL_HARD_CAP_MS,
  LLM_IDLE_TIMEOUT_MS,
  LLM_STALL_WARN_MS,
  watchLlmCall,
} from '@/lib/agent/llm-watchdog';

const startedAt = 1_000_000;

describe('模型请求定时器', () => {
  afterEach(() => vi.useRealTimers());

  it('按最新增量调整静默期限，提醒一次，超时后不再调度', () => {
    vi.useFakeTimers({ now: startedAt });
    const notify = vi.fn();
    const watch = watchLlmCall(startedAt, notify);
    vi.advanceTimersByTime(8_123);
    watch.touch(Date.now());
    vi.advanceTimersByTime(44_999);
    expect(notify).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(notify).toHaveBeenCalledWith('stall', 45_000, 53_123);
    watch.touch(Date.now());
    vi.advanceTimersByTime(120_000);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenLastCalledWith('timeout', 120_000, 173_123);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('提醒前或提醒后停止都能清理计时器，重复停止也安全', () => {
    vi.useFakeTimers({ now: startedAt });
    const notify = vi.fn();
    const first = watchLlmCall(startedAt, notify);
    first.stop();
    first.stop();
    const second = watchLlmCall(Date.now(), notify);
    vi.advanceTimersByTime(45_000);
    second.stop();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(600_000);
    expect(notify).toHaveBeenCalledOnce();
  });
});

describe('单次模型调用看门狗', () => {
  it('刚开始、正在出增量时判定为正常', () => {
    expect(
      judgeLlmCall({
        startedAt,
        lastActivityAt: startedAt,
        now: startedAt + 10_000,
        warned: false,
      }),
    ).toBe('ok');
  });

  it('静默 45 秒提示变慢，只提示一次', () => {
    expect(
      judgeLlmCall({
        startedAt,
        lastActivityAt: startedAt,
        now: startedAt + LLM_STALL_WARN_MS,
        warned: false,
      }),
    ).toBe('stall');
    expect(
      judgeLlmCall({
        startedAt,
        lastActivityAt: startedAt,
        now: startedAt + LLM_STALL_WARN_MS + 5_000,
        warned: true,
      }),
    ).toBe('ok');
  });

  it('一直有增量时，累计时长到 10 分钟才中止', () => {
    const now = startedAt + LLM_CALL_HARD_CAP_MS;
    expect(judgeLlmCall({ startedAt, lastActivityAt: now - 1_000, now, warned: true })).toBe(
      'overrun',
    );
  });

  it('思考型模型几十秒不出正文，只要还在吐增量就不算超时', () => {
    // 回归用例：旧口径按「有没有可见文本」计时，会在 120 秒误杀长思考。
    const now = startedAt + LLM_IDLE_TIMEOUT_MS + 30_000;
    expect(judgeLlmCall({ startedAt, lastActivityAt: now - 2_000, now, warned: true })).toBe('ok');
  });

  it('静默满 120 秒判超时，即使总时长还没到上限', () => {
    const now = startedAt + LLM_IDLE_TIMEOUT_MS;
    expect(judgeLlmCall({ startedAt, lastActivityAt: startedAt, now, warned: true })).toBe(
      'timeout',
    );
  });

  it('静默超时优先于累计上限：两个都到点时报更具体的那一个', () => {
    const now = startedAt + LLM_CALL_HARD_CAP_MS;
    expect(judgeLlmCall({ startedAt, lastActivityAt: startedAt, now, warned: true })).toBe(
      'timeout',
    );
  });

  it('增量恢复后不再提示变慢', () => {
    const now = startedAt + LLM_STALL_WARN_MS + 10_000;
    expect(judgeLlmCall({ startedAt, lastActivityAt: now - 1_000, now, warned: false })).toBe('ok');
  });
});
