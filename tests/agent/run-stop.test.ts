import { describe, expect, it } from 'vitest';
import { formatTokenCount } from '@/lib/agent/run-stop';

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
