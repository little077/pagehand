import { describe, expect, it } from 'vitest';
import {
  formatTokenCount,
  iterationWrapUpStart,
  shouldStopForIterationLimit,
} from '@/lib/agent/run-stop';

describe('formatTokenCount', () => {
  it('四位数以下直接给整数', () => {
    expect(formatTokenCount(0)).toBe('0');
    expect(formatTokenCount(999)).toBe('999');
  });

  it('千级用 K，整数不带小数', () => {
    expect(formatTokenCount(1_000)).toBe('1K');
    expect(formatTokenCount(1_500)).toBe('1.5K');
    expect(formatTokenCount(12_345)).toBe('12.3K');
    expect(formatTokenCount(128_000)).toBe('128K');
  });

  it('百万级用 M，且不会出现 1000K', () => {
    expect(formatTokenCount(999_499)).toBe('999K');
    expect(formatTokenCount(999_500)).toBe('1M');
    expect(formatTokenCount(1_000_000)).toBe('1M');
    expect(formatTokenCount(1_250_000)).toBe('1.3M');
    expect(formatTokenCount(2_000_000)).toBe('2M');
  });

  it('负数与小数按最近整数处理，不产生非法写法', () => {
    expect(formatTokenCount(-5)).toBe('0');
    expect(formatTokenCount(1_499.6)).toBe('1.5K');
  });
});

describe('每轮迭代上限', () => {
  it('第 N 次模型回复仍要调用工具时才停', () => {
    const base = { enabled: true, calls: 150, maxIterations: 150, hasToolCalls: true };
    expect(shouldStopForIterationLimit(base)).toBe(true);
    expect(shouldStopForIterationLimit({ ...base, calls: 149 })).toBe(false);
  });

  it('第 N 次是纯文本最终回答时正常完成', () => {
    expect(
      shouldStopForIterationLimit({
        enabled: true,
        calls: 150,
        maxIterations: 150,
        hasToolCalls: false,
      }),
    ).toBe(false);
  });

  it('开关关闭或上限非法时不停', () => {
    const base = { enabled: true, calls: 999, maxIterations: 150, hasToolCalls: true };
    expect(shouldStopForIterationLimit({ ...base, enabled: false })).toBe(false);
    expect(shouldStopForIterationLimit({ ...base, maxIterations: Number.NaN })).toBe(false);
    expect(shouldStopForIterationLimit({ ...base, maxIterations: 0 })).toBe(true);
  });
});

describe('请求上限收尾起点', () => {
  it('根据已设置的请求上限动态预留收尾空间', () => {
    expect(iterationWrapUpStart(5)).toBe(3);
    expect(iterationWrapUpStart(20)).toBe(17);
    expect(iterationWrapUpStart(150)).toBe(127);
    expect(iterationWrapUpStart(1_000)).toBe(850);
  });

  it('非法上限不计算收尾起点', () => {
    expect(iterationWrapUpStart(Number.NaN)).toBeNull();
    expect(iterationWrapUpStart(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
