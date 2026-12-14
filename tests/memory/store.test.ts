import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearMemories,
  deleteMemory,
  findMemoryByContent,
  listMemories,
  memoriesRevision,
  onMemoryLibraryChanged,
  readMemory,
  saveMemory,
  setMemoryState,
  touchMemories,
} from '@/lib/memory/store';
import { MEMORY_MAX_COUNT, MemoryError } from '@/lib/memory/types';

beforeEach(async () => {
  await clearMemories();
});

async function expectMemoryError(run: () => Promise<unknown>): Promise<MemoryError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(MemoryError);
    return error as MemoryError;
  }
  throw new Error('expected MemoryError');
}

describe('记忆库读写', () => {
  it('写入后能按 id 读回并出现在列表里', async () => {
    const { record, created } = await saveMemory({
      content: '  我只投 Agent 岗  ',
      kind: 'profile',
      origin: 'user',
      source: { sessionId: 'session-1', evidence: '我只投 Agent 岗' },
      now: 100,
    });

    expect(created).toBe(true);
    expect(record.content).toBe('我只投 Agent 岗');
    expect(record).toMatchObject({
      kind: 'profile',
      scope: 'global',
      pinned: false,
      enabled: true,
      origin: 'user',
      createdAt: 100,
      updatedAt: 100,
      lastUsedAt: null,
      useCount: 0,
    });
    expect(await readMemory(record.id)).toEqual(record);
    expect((await listMemories()).map((item) => item.id)).toContain(record.id);
  });

  it('同内容再次写入返回 exists，不覆盖；带 overwrite 才更新并保留 id 与出身', async () => {
    const first = await saveMemory({
      content: '回答先给结论！',
      origin: 'user',
      source: { sessionId: 's1' },
      now: 100,
    });

    const duplicate = await expectMemoryError(() =>
      saveMemory({ content: ' 回答先给结论 ', origin: 'model', now: 200 }),
    );
    expect(duplicate.code).toBe('exists');
    expect(await listMemories()).toHaveLength(1);

    const updated = await saveMemory({
      content: '回答先给结论',
      kind: 'profile',
      pinned: true,
      overwrite: true,
      origin: 'model',
      now: 300,
    });
    expect(updated.created).toBe(false);
    expect(updated.record.id).toBe(first.record.id);
    expect(updated.record.origin).toBe('user');
    expect(updated.record.source).toEqual({ sessionId: 's1' });
    expect(updated.record.createdAt).toBe(100);
    expect(updated.record.updatedAt).toBe(300);
    expect(updated.record.pinned).toBe(true);
    expect(updated.record.kind).toBe('profile');
  });

  it('按 id 编辑不需要 overwrite，也不改 createdAt / origin', async () => {
    const { record } = await saveMemory({ content: '简历投 Agent 岗', now: 100 });
    const edited = await saveMemory({
      id: record.id,
      content: '简历投大模型应用岗',
      kind: 'fact',
      now: 200,
    });
    expect(edited.created).toBe(false);
    expect(edited.record.id).toBe(record.id);
    expect(edited.record.content).toBe('简历投大模型应用岗');
    expect(edited.record.kind).toBe('fact');
    expect(edited.record.createdAt).toBe(100);
    expect(edited.record.updatedAt).toBe(200);
  });

  it('按 id 编辑时撞上另一条已有内容会被拒绝', async () => {
    const first = await saveMemory({ content: '偏好一' });
    await saveMemory({ content: '偏好二' });
    const error = await expectMemoryError(() =>
      saveMemory({ id: first.record.id, content: '偏好二' }),
    );
    expect(error.code).toBe('exists');
  });

  it('编辑不存在的 id 返回 not_found', async () => {
    const error = await expectMemoryError(() =>
      saveMemory({ id: 'missing-id', content: '随便什么' }),
    );
    expect(error.code).toBe('not_found');
  });

  it('超长、敏感内容、非法范围与类型都不落盘', async () => {
    expect((await expectMemoryError(() => saveMemory({ content: '甲'.repeat(281) }))).code).toBe(
      'too_large',
    );
    expect(
      (await expectMemoryError(() => saveMemory({ content: '我的密码是 abc12345' }))).code,
    ).toBe('sensitive_blocked');
    expect(
      (await expectMemoryError(() => saveMemory({ content: '偏好', scope: 'zhipin.com' }))).code,
    ).toBe('invalid_scope');
    expect(
      (await expectMemoryError(() => saveMemory({ content: '偏好', kind: 'secret' }))).code,
    ).toBe('invalid_kind');
    expect(await listMemories()).toHaveLength(0);
  });

  it('达到条数上限后拒绝新增', async () => {
    for (let index = 0; index < MEMORY_MAX_COUNT; index += 1) {
      await saveMemory({ content: `偏好条目 ${index}` });
    }
    const error = await expectMemoryError(() => saveMemory({ content: '再来一条' }));
    expect(error.code).toBe('quota_exceeded');
    expect(await listMemories()).toHaveLength(MEMORY_MAX_COUNT);
  });

  it('启用 / 置顶切换会涨修订号并广播', async () => {
    const { record } = await saveMemory({ content: '回答先给结论' });
    let events = 0;
    const off = onMemoryLibraryChanged(() => {
      events += 1;
    });
    const before = memoriesRevision();

    const next = await setMemoryState(record.id, { pinned: true, enabled: false }, 500);
    expect(next.pinned).toBe(true);
    expect(next.enabled).toBe(false);
    expect(next.updatedAt).toBe(500);
    expect(memoriesRevision()).toBeGreaterThan(before);
    expect(events).toBe(1);

    const missing = await expectMemoryError(() => setMemoryState('nope', { pinned: true }));
    expect(missing.code).toBe('not_found');
    off();
  });

  it('删除是物理删除，第二次删除返回 false', async () => {
    const { record } = await saveMemory({ content: '临时记忆' });
    expect(await deleteMemory(record.id)).toBe(true);
    expect(await readMemory(record.id)).toBeNull();
    expect(await deleteMemory(record.id)).toBe(false);
  });

  it('使用记账只涨 useCount / lastUsedAt，不涨修订号', async () => {
    const { record } = await saveMemory({ content: '回答先给结论' });
    const before = memoriesRevision();

    await touchMemories([record.id], 900);
    await touchMemories([record.id, 'missing-id'], 950);

    const after = await readMemory(record.id);
    expect(after?.useCount).toBe(2);
    expect(after?.lastUsedAt).toBe(950);
    expect(memoriesRevision()).toBe(before);
  });

  it('按内容查找近似记忆', async () => {
    const { record } = await saveMemory({ content: '回答先给结论！' });
    expect((await findMemoryByContent('回答先给结论'))?.id).toBe(record.id);
    expect(await findMemoryByContent('完全不相关的内容')).toBeNull();
  });
});
