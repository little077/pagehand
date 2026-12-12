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

export function formatTokenCount(value: number): string {
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)} 亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} 万`;
  return `${Math.round(value)}`;
}
