/**
 * 收尾守卫：模型说了「我先看看」就结束本轮，是长任务里最常见的假完成。
 * 提示词里已经禁止（第 29 条），但只有运行时兜底才拦得住。
 *
 * 判定要克制：只在本轮没有任何副作用动作、且结论确实是一句进度叙述时提醒一次。
 */

/** 有副作用的工具：做过其中任何一个，就说明这一轮真的动过手，不再提醒。 */
export const SIDE_EFFECT_TOOLS: ReadonlySet<string> = new Set([
  'interact',
  'tab',
  'execute_js',
  'write_file',
  'edit_file',
  'move_file',
  'delete_file',
  'create_dir',
]);

const NARRATION_START_RE =
  /^(好的[，,]?\s*)?(我(先|来|这就)|让我(先|来)?|接下来|现在开始|先(看看|看一下|确认|检查)|开始)/;

/** 有时模型会先说一句现状再叙述下一步（「我看到这是白板。我先确认工具」），不能只认开头。 */
const NARRATION_AFTER_SENTENCE_RE =
  /[。！？\n]\s*(我(先|来|这就)|让我(先|来)?|接下来|现在开始|先(看看|看一下|确认|检查))/;

export const TURN_NUDGE_PROMPT =
  '【继续执行】上一轮只写了进度说明就结束了，任务还没有完成。不要重复「我先看看 / 接下来……」这类叙述，' +
  '直接调用工具继续做；如果确实需要用户提供信息，用 ask_user 明确提问。';

export const TRUNCATION_NUDGE_PROMPT =
  '【继续】上一条输出达到模型的单次上限被截断，任务还没有完成。不要重复已经说过的话，' +
  '直接调用工具继续；需要写长内容时分成几段。';

/**
 * 一句话是不是「进度叙述」而不是结果：
 * 长度短、以「我先 / 接下来 / 让我」开头（或紧跟在第一句之后）、且不是提问。
 */
export function isProgressNarration(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 240) return false;
  if (/[?？]\s*$/.test(trimmed)) return false;
  if (NARRATION_START_RE.test(trimmed)) return true;
  return NARRATION_AFTER_SENTENCE_RE.test(trimmed.slice(0, 120));
}

export interface TurnGuardInput {
  answer: string;
  /** 本轮有副作用的工具调用次数。 */
  sideEffectCalls: number;
  /** 本轮是否已经提醒过（每轮最多一次）。 */
  nudged: boolean;
}

export function shouldNudgeTurn(input: TurnGuardInput): boolean {
  if (input.nudged) return false;
  if (input.sideEffectCalls > 0) return false;
  return isProgressNarration(input.answer);
}

/**
 * 模型撞到单次输出上限（`length`）时，正文往往只剩半句，工具也没来得及调。
 * 这种情况也要催一次，否则一轮会以「说了一半」结束。
 */
export function shouldNudgeTruncated(input: {
  answer: string;
  sideEffectCalls: number;
  nudged: boolean;
  finishReason?: string | null;
}): boolean {
  if (input.nudged) return false;
  if (input.sideEffectCalls > 0) return false;
  if (input.finishReason !== 'length') return false;
  const trimmed = input.answer.trim();
  return trimmed.length > 0 && trimmed.length <= 400;
}
