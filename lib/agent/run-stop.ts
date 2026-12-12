/**
 * 一轮任务怎么结束的，以及结束时的用量。
 *
 * 这里不再有「单轮预算」：调用次数、token、时长都不设上限，只有三类护栏会让一轮提前停下——
 * 重复调用没有进展（stuck）、单次模型调用超时（llm_timeout）、用户主动停止（aborted）。
 */

export type StopReason = 'completed' | 'stuck' | 'llm_timeout' | 'aborted' | 'error';

export interface RunStopInfo {
  reason: StopReason;
  calls: number;
  tokens: number;
  cacheRead: number;
  elapsedMs: number;
}

/**
 * token 数一律按 K / M 展示，和模型厂商的窗口标称写法一致（128K、1M）。
 * 保留一位小数；整数值不带 `.0`，三位数以上的整数部分不再收小数，避免「240.0K」这种啰嗦写法。
 */
function scaled(value: number): string {
  if (value >= 100) return String(Math.round(value));
  return value.toFixed(1).replace(/\.0$/, '');
}

export function formatTokenCount(value: number): string {
  const count = Math.max(0, Math.round(value));
  if (count < 1_000) return String(count);
  // 999_500 起进位到 M，否则会出现「1000K」。
  if (count < 999_500) return `${scaled(count / 1_000)}K`;
  return `${scaled(count / 1_000_000)}M`;
}
