import type { ReadOutcome } from '@/lib/page/reader';
import { currentReadScope } from './runtime';

/** 同一次读取的判定范围：标签页、地址、区域、模式、框架和分页位置。 */
export interface RepeatReadInfo {
  chars: number;
  head: string;
  tail: string;
  secondsAgo: number;
}

interface ReadMemo {
  content: string;
  head: string;
  tail: string;
  at: number;
}

const MAX_ENTRIES = 24;
const TTL_MS = 10 * 60_000;
const EDGE_CHARS = 160;

const entries = new Map<string, ReadMemo>();

function readKey(outcome: ReadOutcome): string {
  return [
    currentReadScope(),
    outcome.tabId,
    outcome.url,
    outcome.selector ?? '',
    outcome.mode,
    outcome.frameId,
    outcome.offset,
    outcome.tail ? 'tail' : 'head',
  ].join('\u0000');
}

/**
 * 记录本次读取，并判断它是否与上一次完全相同。
 *
 * 只有内容逐字一致才返回 RepeatReadInfo；页面变化、换区域或超过 10 分钟都会
 * 重新返回完整内容。这样模型可以省掉重复读同一段的上下文，而不会读到旧内容。
 */
export function rememberRead(outcome: ReadOutcome): RepeatReadInfo | null {
  const key = readKey(outcome);
  const content = outcome.content;
  const now = Date.now();
  const previous = entries.get(key);
  const secondsAgo = previous ? Math.max(0, Math.round((now - previous.at) / 1000)) : 0;
  const memo: ReadMemo = {
    content,
    head: content.slice(0, EDGE_CHARS),
    tail: content.slice(-EDGE_CHARS),
    at: now,
  };

  entries.delete(key);
  entries.set(key, memo);
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }

  if (!previous || previous.content !== content || now - previous.at > TTL_MS) return null;
  return {
    chars: content.length,
    head: previous.head,
    tail: previous.tail,
    secondsAgo,
  };
}

export function resetReadCache(): void {
  entries.clear();
}
