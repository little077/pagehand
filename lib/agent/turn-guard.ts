import type { InteractAction } from '@/lib/page/interact';
import { isWriteCall } from '@/lib/tools/chrome-api-whitelist';
import { isMutatingAction } from './action-safety';

/**
 * 收尾守卫：模型说了「我先看看」就结束本轮，是长任务里最常见的假完成。
 * 提示词里已经禁止（第 29 条），但只有运行时兜底才拦得住。
 *
 * 判定要克制：只在本轮没有任何副作用动作、且结论确实是一句进度叙述时提醒一次。
 */

/** 一旦尝试写入，即使报错也可能已有部分改动，避免自动催办再次执行。 */
const WRITE_TOOLS = new Set([
  'tab',
  'execute_js',
  'write_file',
  'job_report',
  'edit_file',
  'move_file',
  'delete_file',
  'create_dir',
  'todo',
]);

/** 同一个工具可以读也可以写。网页抓取产生的临时缓存不算用户交付文件。 */
export function hasSideEffect(tool: string, args: unknown, details?: unknown): boolean {
  const input = args as { action?: unknown; namespace?: unknown; method?: unknown } | null;
  const action = input?.action;
  switch (tool) {
    case 'chrome_api':
      return (
        typeof input?.namespace === 'string' &&
        typeof input.method === 'string' &&
        isWriteCall(input.namespace, input.method)
      );
    case 'interact':
      return typeof action === 'string' && isMutatingAction(action as InteractAction);
    case 'memory':
    case 'profile':
    case 'skill':
      return action === 'write' || action === 'delete';
    case 'flow':
      return action !== 'status';
    case 'ask_file': {
      const savedCount = (details as { savedCount?: unknown } | null)?.savedCount;
      return typeof savedCount === 'number' && savedCount > 0;
    }
    default:
      return WRITE_TOOLS.has(tool);
  }
}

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

export const ITERATION_WRAP_UP_PROMPT =
  '【请求预算收尾】停止新的搜索、页面浏览和其他探索。把已经获得的成果写入现有交付文件；' +
  'BOSS 岗位采集用 job_report 保存本批余量和续采位置到同一份报告，未完成城市标为暂停，不另建进度文件。' +
  '其他任务若还没完成，更新已有进度文件；没有可续写的文件时，在 files/继续任务.md 保存已完成内容、未完成事项和下一步。' +
  '最后说明已完成内容、文件路径和未完成部分。' +
  '若已有 TODO 清单，只更新已有项，不要新建清单。此阶段只可读取已有文件或已保存结果、写入或编辑文件、' +
  '更新已有 TODO，不执行其他工具操作。';

export const ITERATION_FINAL_PROMPT =
  '【最后一次请求】本次是本轮请求上限内最后一次模型请求，不要调用工具。直接总结已完成内容、已保存文件及路径、' +
  '尚未完成的内容和续作方法；没有保存的内容要明确说明，不要声称已经保存。';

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
