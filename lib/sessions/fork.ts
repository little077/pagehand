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
  /** 保留这些条目后，模型上下文里应该留下几条用户消息。 */
  keptUserCount: number;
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
  return { items, keptUserCount: items.filter((item) => item.kind === 'user').length };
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
