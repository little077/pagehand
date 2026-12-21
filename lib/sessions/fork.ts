import { TRUNCATION_NUDGE_PROMPT, TURN_NUDGE_PROMPT } from '@/lib/agent/turn-guard';
import type { ChatItem } from '@/lib/ipc/protocol';
import {
  resolveTitle,
  type SessionRecord,
  type SessionTitle,
  UNTITLED_SESSION_LABEL,
} from './record';

export interface ForkPlan {
  /** 新分支保留的 UI 条目（已去掉跑到一半的步骤）。 */
  items: ChatItem[];
  /** 需要保留的模型 user 消息数，包括先前轮次的内部催办。 */
  keptUserCount: number;
}

// 旧记录没有 promptIndex。只有模型多出了 user 消息且内容完整匹配时，才把它算作催办。
function legacyPromptCount(record: SessionRecord, kept: number): number {
  const users = record.items.filter((item) => item.kind === 'user');
  const prompts: { content: unknown; repliesBefore: number }[] = [];
  let replies = 0;
  for (const raw of record.messages) {
    const message = raw as { role?: string; content?: unknown } | null;
    if (message?.role === 'assistant') replies++;
    if (message?.role === 'user')
      prompts.push({ content: message.content, repliesBefore: replies });
  }
  let extra = prompts.length - users.length;
  if (extra <= 0 || kept === 0) return kept;
  let visible = 0;
  let turnStart = 0;
  for (const [index, prompt] of prompts.entries()) {
    const { content, repliesBefore } = prompt;
    const text = Array.isArray(content) && content.length === 1 ? content[0]?.text : content;
    // 用户也可能原样粘贴催办文案，此时用上一轮实际回复数判定它是否已经结束。
    const previousCalls = users[visible - 1]?.run?.calls ?? 0;
    if (
      extra > 0 &&
      visible > 0 &&
      (users[visible]?.text !== text || repliesBefore - turnStart < previousCalls) &&
      (text === TURN_NUDGE_PROMPT || text === TRUNCATION_NUDGE_PROMPT)
    ) {
      extra--;
      continue;
    }
    if (visible === kept) return index;
    turnStart = repliesBefore;
    visible++;
  }
  return prompts.length;
}

/**
 * 在指定条目处分叉：`include` 为 true 表示「保留这一条」，false 表示「从这一条之前重来」。
 *
 * 末尾的 running 工具 / streaming 回答不全带过去——那是半截状态，新分支续跑时会卡住。
 */
export function planFork(
  record: SessionRecord,
  atItemId: string,
  include: boolean,
): ForkPlan | null {
  const index = record.items.findIndex((item) => item.id === atItemId);
  if (index < 0) return null;

  let end = include ? index + 1 : index;
  while (end > 0) {
    const item = record.items[end - 1];
    if (!item) break;
    if (item.kind === 'tool' && item.status === 'running') {
      end -= 1;
      continue;
    }
    if (item.kind === 'assistant' && item.status === 'streaming') {
      end -= 1;
      continue;
    }
    // 回答了半截的提问也一起退掉：留下一条没有回答的用户消息，
    // 新分支续聊时会出现两条连续的用户消息。
    if (item.kind === 'user') {
      end -= 1;
      continue;
    }
    break;
  }

  const items = record.items.slice(0, end);
  const next = record.items.slice(end).find((item) => item.kind === 'user');
  const keptUserCount =
    next?.promptIndex ??
    legacyPromptCount(record, items.filter((item) => item.kind === 'user').length);
  return { items, keptUserCount };
}

/**
 * 按「保留几条用户消息」切模型上下文。
 *
 * 不能在任意位置切：assistant 的 toolCall 和 tool 结果必须成对，否则下一轮请求会被
 * 模型端拒绝。切点固定在下一条用户消息之前，天然满足这个约束。
 */
export function trimMessages(messages: readonly unknown[], keptUserCount: number): unknown[] {
  let seen = 0;
  for (let index = 0; index < messages.length; index += 1) {
    const role = (messages[index] as { role?: unknown } | null | undefined)?.role;
    if (role !== 'user') continue;
    if (seen === keptUserCount) return messages.slice(0, index);
    seen += 1;
  }
  return messages.slice();
}

/** 分叉出来的会话标题：「原标题 · 分叉」，并把它写进 custom，避免之后被 AI 总结覆盖。 */
export function forkTitleOf(title: SessionTitle): SessionTitle {
  const base = resolveTitle(title).text || UNTITLED_SESSION_LABEL;
  return { custom: `${base} · 分叉`, ai: null, fromPrompt: title.fromPrompt };
}
