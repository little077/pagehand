import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ContextBlock } from './types';

/** 单个归档文件的目标上限；VFS 单文件上限是 100 万字，这里留出余量给后续追加。 */
export const ARCHIVE_CHUNK_CHARS = 700_000;

function messageText(message: AgentMessage): string {
  if (typeof message.content === 'string') return message.content;
  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}

/**
 * 把被压缩掉的块还原成可读原文。
 * 每段前面标出块 id、角色和工具名：回读时能分清“谁说的、哪一步返回的”，
 * 否则一份几万字的归档读起来和杂糅的日志没有区别。
 */
export function renderArchiveText(blocks: readonly ContextBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    for (const message of block.messages) {
      const text = messageText(message);
      if (!text.trim()) continue;
      if (message.role === 'toolResult') {
        const failed = message.isError ? '（失败）' : '';
        parts.push(`## [${block.id}] 工具 ${message.toolName}${failed}\n\n${text}`);
      } else if (message.role === 'assistant') {
        parts.push(`## [${block.id}] 助手\n\n${text}`);
      } else if (message.role === 'user') {
        parts.push(`## [${block.id}] 用户\n\n${text}`);
      } else {
        parts.push(`## [${block.id}] 系统\n\n${text}`);
      }
    }
  }
  return parts.join('\n\n');
}

/** 按 VFS 单文件上限切块；只有真的写不下时才切成多份，避免无意义的碎文件。 */
export function archiveChunks(text: string, limit = ARCHIVE_CHUNK_CHARS): string[] {
  if (text.length <= limit) return text ? [text] : [];
  const chunks: string[] = [];
  for (let start = 0; start < text.length; start += limit) {
    chunks.push(text.slice(start, start + limit));
  }
  return chunks;
}
