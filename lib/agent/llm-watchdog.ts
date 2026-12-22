/**
 * 单次模型调用的看门狗。从发起请求开始计时，等待响应头和重试共用同一份时间。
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

/** 只在下一个阈值到期时检查。收到增量只更新时间，避免每个 token 都重建定时器。 */
export function watchLlmCall(
  startedAt: number,
  notify: (verdict: Exclude<LlmWatchVerdict, 'ok'>, idleMs: number, elapsedMs: number) => void,
) {
  let lastActivityAt = startedAt;
  let warned = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function schedule() {
    const idleLimit = warned ? LLM_IDLE_TIMEOUT_MS : LLM_STALL_WARN_MS;
    const deadline = Math.min(lastActivityAt + idleLimit, startedAt + LLM_CALL_HARD_CAP_MS);
    timer = setTimeout(check, Math.max(0, deadline - Date.now()));
  }

  function check() {
    if (timer === undefined) return;
    timer = undefined;
    const now = Date.now();
    const verdict = judgeLlmCall({ startedAt, lastActivityAt, warned, now });
    if (verdict === 'stall') warned = true;
    if (verdict === 'ok' || verdict === 'stall') schedule();
    if (verdict !== 'ok') notify(verdict, now - lastActivityAt, now - startedAt);
  }

  schedule();
  return {
    touch(now: number) {
      lastActivityAt = now;
    },
    stop() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
