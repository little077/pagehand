import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  listArtifactsBySession,
  putArtifact,
  readArtifactRange,
  removeArtifactsBySession,
  searchArtifact,
} from '@/lib/sessions/artifacts';

describe('上下文原文外置', () => {
  it('同一段原文只存一份，并能按范围回读', async () => {
    const sessionId = 'session-artifacts-range';
    const text = '第一行：退款政策\n第二行：物流说明\n第三行：退款时效';
    const first = await putArtifact({
      sessionId,
      kind: 'tool_result',
      tool: 'read_page',
      text,
    });
    const second = await putArtifact({
      sessionId,
      kind: 'tool_result',
      tool: 'read_page',
      text,
    });
    expect(second.id).toBe(first.id);
    expect(first.chars).toBe(text.length);

    const range = await readArtifactRange(first.id, 0, 8);
    expect(range?.text).toBe(text.slice(0, 8));
    expect(range?.hasMore).toBe(true);

    const search = await searchArtifact(first.id, '退款');
    expect(search?.matches).toHaveLength(2);
  });

  it('按会话列出并清理', async () => {
    const sessionId = 'session-artifacts-list';
    await putArtifact({ sessionId, kind: 'page', text: 'aaa' });
    await putArtifact({ sessionId, kind: 'page', text: 'bbb' });
    expect(await listArtifactsBySession(sessionId)).toHaveLength(2);
    await removeArtifactsBySession(sessionId);
    expect(await listArtifactsBySession(sessionId)).toHaveLength(0);
  });

  it('找不到的 id 返回 null', async () => {
    expect(await readArtifactRange('missing', 0, 10)).toBeNull();
    expect(await searchArtifact('missing', 'x')).toBeNull();
  });
});
