import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyMemoryOps } from '@/lib/memory/auto-apply';
import { clearMemories, listMemories, listMemoryLogs, saveMemory } from '@/lib/memory/store';
import { MEMORY_DAILY_ADD_LIMIT, type MemoryOp } from '@/lib/memory/types';

beforeEach(async () => {
  await clearMemories();
});

describe('自动应用记忆操作', () => {
  it('提炼新增：直接写入 model 来源的记忆并记日志，不置顶', async () => {
    const log = await applyMemoryOps(
      [
        {
          op: 'add',
          content: '我只投 Agent 岗',
          kind: 'profile',
          scope: 'global',
          evidence: '用户本轮原话',
        },
      ],
      { kind: 'extract', sessionId: 's-1', now: 1_000 },
    );

    expect(log).not.toBeNull();
    expect(log?.kind).toBe('extract');
    expect(log?.sessionId).toBe('s-1');
    expect(log?.counts).toEqual({ add: 1, update: 0, merge: 0, disable: 0 });
    expect(log?.summary).toBe('新增 1 条');
    expect(log?.details).toEqual(['新增：我只投 Agent 岗']);

    const memories = await listMemories();
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({
      content: '我只投 Agent 岗',
      kind: 'profile',
      pinned: false,
      enabled: true,
      origin: 'model',
      source: { sessionId: 's-1', evidence: '用户本轮原话' },
      auto: { kind: 'extract', at: 1_000, sessionId: 's-1', note: '自动提炼' },
    });
    const logs = await listMemoryLogs(5);
    expect(logs.map((entry) => entry.id)).toEqual([log?.id]);
  });

  it('新增时按内容精确去重，且整理任务不允许新增', async () => {
    await saveMemory({ content: '回答先给结论', now: 10 });
    const duplicate = await applyMemoryOps(
      [
        {
          op: 'add',
          content: ' 回答先给结论！',
          kind: 'preference',
          scope: 'global',
        },
      ],
      { kind: 'extract', now: 20 },
    );
    expect(duplicate).toBeNull();
    expect(await listMemories()).toHaveLength(1);

    const organizeAdd = await applyMemoryOps(
      [{ op: 'add', content: '新偏好', kind: 'preference', scope: 'global' }],
      { kind: 'organize', now: 30 },
    );
    expect(organizeAdd).toBeNull();
    expect(await listMemories()).toHaveLength(1);
  });

  it('更新已有记忆：保留 id 与 origin，记录自动整理来源', async () => {
    const { record } = await saveMemory({ content: '回答先给结论', kind: 'preference', now: 10 });
    const log = await applyMemoryOps(
      [
        {
          op: 'update',
          id: record.id,
          content: '回答先给结论，再展开细节',
          kind: 'preference',
          scope: 'global',
        },
      ],
      { kind: 'organize', now: 50 },
    );
    expect(log?.counts.update).toBe(1);
    expect(log?.summary).toBe('更新 1 条');
    const [updated] = await listMemories();
    expect(updated).toMatchObject({
      id: record.id,
      content: '回答先给结论，再展开细节',
      origin: 'user',
      auto: { kind: 'organize', at: 50, note: '整理改写' },
    });
  });

  it('合并相似记忆：保留第一条并改写内容，其余停用（不删除）并记 mergedInto', async () => {
    const first = await saveMemory({ content: '回答先给结论', pinned: true, now: 10 });
    const second = await saveMemory({ content: '先说结论再展开', now: 20 });
    const op: MemoryOp = {
      op: 'merge',
      ids: [first.record.id, second.record.id],
      content: '回答先给结论，再展开细节',
      kind: 'preference',
      scope: 'global',
    };

    const log = await applyMemoryOps([op], { kind: 'organize', now: 60 });

    expect(log?.counts.merge).toBe(1);
    expect(log?.summary).toBe('合并 1 组');
    expect(log?.details).toEqual(['合并 2 条 → 回答先给结论，再展开细节']);
    const memories = await listMemories();
    const keeper = memories.find((item) => item.id === first.record.id);
    const merged = memories.find((item) => item.id === second.record.id);
    expect(keeper).toMatchObject({
      content: '回答先给结论，再展开细节',
      enabled: true,
      pinned: true,
      auto: { kind: 'organize', at: 60, note: '整理合并' },
    });
    expect(merged).toMatchObject({
      enabled: false,
      mergedInto: first.record.id,
      auto: { kind: 'organize', at: 60, note: '整理合并' },
    });
    expect(merged?.disabledReason).toContain('已合并到');
  });

  it('停用只改状态不删除，并写下原因', async () => {
    const { record } = await saveMemory({ content: '旧口径：只看月薪', now: 10 });
    const log = await applyMemoryOps(
      [{ op: 'disable', id: record.id, reason: '用户改口径为看年包' }],
      { kind: 'organize', now: 70 },
    );
    expect(log?.counts.disable).toBe(1);
    expect(log?.details).toEqual(['停用：旧口径：只看月薪（用户改口径为看年包）']);
    const memories = await listMemories();
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({
      id: record.id,
      enabled: false,
      disabledReason: '用户改口径为看年包',
      auto: { kind: 'organize', at: 70, note: '整理停用' },
    });
  });

  it('不存在的目标或没有生效的操作返回 null，不写日志', async () => {
    const log = await applyMemoryOps([{ op: 'disable', id: 'missing', reason: 'x' }], {
      kind: 'organize',
      now: 80,
    });
    expect(log).toBeNull();
    expect(await listMemoryLogs(5)).toEqual([]);
  });

  it('自动提炼每天新增有上限（20 条）', async () => {
    const ops: MemoryOp[] = Array.from({ length: MEMORY_DAILY_ADD_LIMIT + 1 }, (_, index) => ({
      op: 'add',
      content: `偏好条目 ${index}`,
      kind: 'preference',
      scope: 'global',
    }));
    const log = await applyMemoryOps(ops, { kind: 'extract', now: 100_000 });
    expect(log?.counts.add).toBe(MEMORY_DAILY_ADD_LIMIT);
    expect(await listMemories()).toHaveLength(MEMORY_DAILY_ADD_LIMIT);

    const extra = await applyMemoryOps(
      [{ op: 'add', content: '第 21 条', kind: 'preference', scope: 'global' }],
      { kind: 'extract', now: 100_001 },
    );
    expect(extra).toBeNull();

    const nextDay = await applyMemoryOps(
      [{ op: 'add', content: '第二天的新条目', kind: 'preference', scope: 'global' }],
      { kind: 'extract', now: 100_000 + 24 * 60 * 60 * 1000 },
    );
    expect(nextDay?.counts.add).toBe(1);
  });
});
