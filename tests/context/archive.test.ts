import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { describe, expect, it } from 'vitest';
import { ARCHIVE_CHUNK_CHARS, archiveChunks, renderArchiveText } from '@/lib/context/archive';
import type { ContextBlock } from '@/lib/context/types';

function block(id: string, messages: AgentMessage[]): ContextBlock {
  return { id, role: 'tool', start: 0, end: messages.length, messages, tokens: 0 };
}

describe('压缩归档原文', () => {
  it('按角色和工具名分段，回读时能分清谁说的', () => {
    const text = renderArchiveText([
      block('b1', [
        { role: 'user', content: '把评论看完', timestamp: 1 } as AgentMessage,
        {
          role: 'assistant',
          content: [{ type: 'text', text: '先读页面' }],
          timestamp: 2,
        } as AgentMessage,
        {
          role: 'toolResult',
          toolCallId: 'c1',
          toolName: 'read_page',
          content: [{ type: 'text', text: '第 1 条评论' }],
          isError: false,
          timestamp: 3,
        } as AgentMessage,
        {
          role: 'toolResult',
          toolCallId: 'c2',
          toolName: 'collect',
          content: [{ type: 'text', text: '选择器失效' }],
          isError: true,
          timestamp: 4,
        } as AgentMessage,
      ]),
    ]);

    expect(text).toContain('## [b1] 用户');
    expect(text).toContain('把评论看完');
    expect(text).toContain('## [b1] 助手');
    expect(text).toContain('## [b1] 工具 read_page');
    expect(text).toContain('第 1 条评论');
    expect(text).toContain('工具 collect（失败）');
  });

  it('空块不产生空标题', () => {
    const text = renderArchiveText([
      block('b1', [
        {
          role: 'assistant',
          content: [{ type: 'text', text: '   ' }],
          timestamp: 1,
        } as AgentMessage,
      ]),
    ]);
    expect(text).toBe('');
  });

  it('超过单文件上限才切块，否则保持一份', () => {
    expect(archiveChunks('')).toEqual([]);
    expect(archiveChunks('短内容')).toEqual(['短内容']);

    const long = 'a'.repeat(ARCHIVE_CHUNK_CHARS + 10);
    const chunks = archiveChunks(long);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(ARCHIVE_CHUNK_CHARS);
    expect(chunks.join('')).toBe(long);
  });
});
