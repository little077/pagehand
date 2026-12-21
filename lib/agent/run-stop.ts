/**
 * 一轮任务怎么结束的，以及结束时的用量。
 *
 * 默认开启「单轮迭代上限」：一轮最多 150 次模型请求（一条 assistant 回复算 1 次）。
 * 其余护栏：重复调用没有进展（stuck）、单次模型调用超时（llm_timeout）、用户主动停止（aborted）。
 * 关闭迭代上限后，调用次数、token、时长都不设上限。
 */

export type StopReason =
  | 'completed'
  | 'permission_denied'
  | 'stuck'
  | 'llm_timeout'
  | 'aborted'
  | 'error'
  | 'iteration_limit';

/**
 * 收到一条带工具调用的模型回复后，是否已经该停下。
 * 只数模型请求（assistant 消息）：一条回复里带多个工具调用仍然只算 1 次。
 * 第 N 次回复如果已经是纯文本最终回答（没有工具调用），正常完成，不触发上限。
 */
export function shouldStopForIterationLimit(input: {
  enabled: boolean;
  calls: number;
  maxIterations: number;
  hasToolCalls: boolean;
}): boolean {
  if (!input.enabled || !input.hasToolCalls) return false;
  if (!Number.isFinite(input.maxIterations)) return false;
  const limit = Math.max(1, Math.floor(input.maxIterations));
  return input.calls >= limit;
}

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
