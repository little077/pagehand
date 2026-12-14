import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { clearMemories, listMemories } from '@/lib/memory/store';
import { memoryTool } from '@/lib/tools/memory';
import { setReadScope } from '@/lib/tools/runtime';

beforeEach(async () => {
  await clearMemories();
});

afterEach(() => {
  setReadScope(null);
  vi.restoreAllMocks();
});

function textOf(result: { content: unknown[] }): string {
  return (result.content[0] as { text: string }).text;
}

describe('memory 工具', () => {
  it('write 缺 content 时给可行动的错误，不落库', async () => {
    const result = await memoryTool.execute('c1', { action: 'write' }, undefined);

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('missing_argument');
    expect(textOf(result)).toContain('content');
    expect(await listMemories()).toHaveLength(0);
  });

  it('write 成功后能 list / read 读回，来源记为当前会话', async () => {
    setReadScope('memory-tool-session');
    const created = await memoryTool.execute(
      'c2',
      { action: 'write', content: '我只投 Agent 岗', kind: 'profile', scope: 'global' },
      undefined,
    );

    expect(created.isError).toBeUndefined();
    expect(created.details).toMatchObject({ created: true, kind: 'profile', scope: 'global' });
    const id = created.details.id as string;

    const list = await memoryTool.execute('c3', { action: 'list' }, undefined);
    expect(textOf(list)).toContain('共 1 条记忆');
    expect(textOf(list)).toContain(id);

    const read = await memoryTool.execute('c4', { action: 'read', id }, undefined);
    expect(textOf(read)).toContain('我只投 Agent 岗');
    expect(textOf(read)).toContain('不是规则');

    const stored = (await listMemories())[0];
    expect(stored?.origin).toBe('model');
    expect(stored?.source).toMatchObject({ sessionId: 'memory-tool-session' });
  });

  it('重复写入返回 exists，带 overwrite 才更新', async () => {
    const first = await memoryTool.execute(
      'c5',
      { action: 'write', content: '回答先给结论！', pinned: true },
      undefined,
    );
    expect(first.details.created).toBe(true);

    const again = await memoryTool.execute(
      'c6',
      { action: 'write', content: '回答先给结论' },
      undefined,
    );
    expect(again.isError).toBe(true);
    expect(again.details.code).toBe('exists');

    const updated = await memoryTool.execute(
      'c7',
      { action: 'write', content: '回答先给结论', overwrite: true },
      undefined,
    );
    expect(updated.isError).toBeUndefined();
    expect(updated.details.created).toBe(false);
    expect(updated.details.id).toBe(first.details.id);
    expect(await listMemories()).toHaveLength(1);
  });

  it('敏感信息不落库并返回 sensitive_blocked', async () => {
    const result = await memoryTool.execute(
      'c8',
      { action: 'write', content: '我的验证码是 294817' },
      undefined,
    );
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('sensitive_blocked');
    expect(await listMemories()).toHaveLength(0);
  });

  it('超长内容返回 too_large，非法范围返回 invalid_scope', async () => {
    const tooLong = await memoryTool.execute(
      'c9',
      { action: 'write', content: '甲'.repeat(300) },
      undefined,
    );
    expect(tooLong.isError).toBe(true);
    expect(tooLong.details.code).toBe('too_large');

    const badScope = await memoryTool.execute(
      'c10',
      { action: 'write', content: '只对某个站生效', scope: 'zhipin.com' },
      undefined,
    );
    expect(badScope.isError).toBe(true);
    expect(badScope.details.code).toBe('invalid_scope');
  });

  it('search 按当前页域名过滤：命中全局与匹配站点，不跨站', async () => {
    await memoryTool.execute(
      'c11',
      { action: 'write', content: 'BOSS直聘的薪资只按年包算', scope: 'site:zhipin.com' },
      undefined,
    );
    await memoryTool.execute(
      'c12',
      { action: 'write', content: '小红书笔记要带话题', scope: 'site:xiaohongshu.com' },
      undefined,
    );
    await memoryTool.execute('c13', { action: 'write', content: '回答先给结论' }, undefined);

    vi.spyOn(browser.tabs, 'query').mockResolvedValue([
      { url: 'https://www.zhipin.com/web/geek/jobs?query=agent' },
    ] as never);

    const salary = await memoryTool.execute('c14', { action: 'search', query: '薪资' }, undefined);
    expect(textOf(salary)).toContain('年包');
    expect(textOf(salary)).not.toContain('话题');

    const redbook = await memoryTool.execute('c15', { action: 'search', query: '话题' }, undefined);
    expect(textOf(redbook)).toContain('没有找到');

    const explicit = await memoryTool.execute(
      'c16',
      { action: 'search', query: '话题', scope: 'site:xiaohongshu.com' },
      undefined,
    );
    expect(textOf(explicit)).toContain('小红书笔记要带话题');
  });

  it('search 没结果时如实说明，不编造', async () => {
    const miss = await memoryTool.execute(
      'c17',
      { action: 'search', query: '从没记过' },
      undefined,
    );
    expect(miss.isError).toBeUndefined();
    expect(textOf(miss)).toContain('没有找到');
    expect(textOf(miss)).toContain('不要编一条');
  });

  it('read / delete 找不到时返回 not_found 并列出最接近的记忆', async () => {
    await memoryTool.execute('c18', { action: 'write', content: '回答先给结论' }, undefined);

    const readMiss = await memoryTool.execute('c19', { action: 'read', id: 'nope' }, undefined);
    expect(readMiss.isError).toBe(true);
    expect(readMiss.details.code).toBe('not_found');
    expect(textOf(readMiss)).toContain('回答先给结论');

    const deleteMiss = await memoryTool.execute(
      'c20',
      { action: 'delete', id: 'missing' },
      undefined,
    );
    expect(deleteMiss.isError).toBe(true);
    expect(deleteMiss.details.code).toBe('not_found');
  });

  it('delete 删除后 read 读不到，list 为空', async () => {
    const created = await memoryTool.execute(
      'c21',
      { action: 'write', content: '临时偏好' },
      undefined,
    );
    const id = created.details.id as string;

    const removed = await memoryTool.execute('c22', { action: 'delete', id }, undefined);
    expect(removed.isError).toBeUndefined();
    expect(textOf(removed)).toContain('已删除记忆');

    const read = await memoryTool.execute('c23', { action: 'read', id }, undefined);
    expect(read.isError).toBe(true);
    const list = await memoryTool.execute('c24', { action: 'list' }, undefined);
    expect(textOf(list)).toContain('还没有任何记忆');
  });
});
