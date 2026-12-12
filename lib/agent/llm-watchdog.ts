/**
 * 单次模型调用的看门狗。纯判定，方便单测；真正的 abort 由 session 执行。
 *
 * 判活看「流上还有没有增量」，不看「用户看见了几行字」：思考型模型可能几十秒
 * 只吐 reasoning token，界面一个字都不动，但请求是活的——按可见文本掐它会把
 * 长任务误杀成超时。所以拆成三段：
 * - stall：静默 45 秒，先告诉用户还在生成，别让他对着转圈猜。
 * - timeout：静默 120 秒，认为连接真的死了，中止。
 * - overrun：单次调用累计 10 分钟，即使一直在吐也中止，避免一轮拖到没完。
 */

/** 静默 45 秒：还没有增量，就在界面上说明模型在慢慢生成，而不是让用户猜。 */
export const LLM_STALL_WARN_MS = 45_000;

/** 静默 120 秒：连增量都没有，认为这次调用已经死透，中止等待。 */
export const LLM_IDLE_TIMEOUT_MS = 120_000;

/** 单次调用累计 10 分钟：即使还在增量也中止，防止无限吐字把一轮拖垮。 */
export const LLM_CALL_HARD_CAP_MS = 600_000;

export type LlmWatchVerdict = 'ok' | 'stall' | 'timeout' | 'overrun';

export function judgeLlmCall(input: {
  startedAt: number;
  /** 最后一次流式增量的时间；首个增量之前等于 startedAt。 */
  lastActivityAt: number;
  now: number;
  warned: boolean;
}): LlmWatchVerdict {
  const idleMs = input.now - input.lastActivityAt;
  if (idleMs >= LLM_IDLE_TIMEOUT_MS) return 'timeout';
  if (input.now - input.startedAt >= LLM_CALL_HARD_CAP_MS) return 'overrun';
  if (!input.warned && idleMs >= LLM_STALL_WARN_MS) return 'stall';
  return 'ok';
}
