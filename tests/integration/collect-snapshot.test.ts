import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { artifactStore } from '@/lib/context/artifact-store';
import { type CollectRequest, collectInPage } from '@/lib/page/collect';
import { collectTool } from '@/lib/tools/collect';
import { readArtifactTool } from '@/lib/tools/read-artifact';
import { setReadScope } from '@/lib/tools/runtime';
import { withResultBudget } from '@/lib/tools/with-result-budget';

const mocks = vi.hoisted(() => ({ query: vi.fn(), inject: vi.fn() }));
vi.mock('wxt/browser', () => ({
  browser: { tabs: { query: mocks.query }, scripting: { executeScript: mocks.inject } },
}));

const session = 'collect-test';
const tool = withResultBudget(collectTool);

type Batch = Awaited<ReturnType<typeof collectTool.execute>>;

function body(batch: Batch) {
  const block = batch.content[0];
  return block?.type === 'text' ? block.text : '';
}

function snapshotId(batch: Batch): string {
  if ('error' in batch.details || !batch.details.snapshotId) {
    throw new Error(`缺少列表快照 ${body(batch)}`);
  }
  return batch.details.snapshotId;
}

beforeEach(() => {
  setReadScope(session);
  document.body.innerHTML = Array.from({ length: 120 }, (_, i) => `<p>岗位${i + 1}</p>`).join('');
  mocks.query.mockReset().mockResolvedValue([{ id: 7, url: 'https://example.com/list' }]);
  mocks.inject
    .mockReset()
    .mockImplementation(async ({ args }: { args: [CollectRequest] }) => [
      { frameId: 0, result: await collectInPage(args[0]) },
    ]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  setReadScope(null);
  document.body.replaceChildren();
  await artifactStore.removeBySession(session);
});

describe('采集快照', () => {
  it('120 条分 50、50、20 读取，外置预览保留下一批位置，关闭页面后仍能续读', async () => {
    const first = await tool.execute('a', { selector: 'p', limit: 50 }, undefined);
    const id = snapshotId(first);
    expect(first.details).toMatchObject({ unique: 120, returned: 50, nextOffset: 50 });
    expect(body(first)).toContain(`snapshot_id: "${id}", offset: 50`);
    expect(body(first)).not.toContain('岗位51');
    document.body.replaceChildren();
    mocks.query.mockResolvedValue([]);
    setReadScope(null);
    setReadScope(session);
    const second = await tool.execute('b', { snapshot_id: id, offset: 50, limit: 50 }, undefined);
    expect(second.details).toMatchObject({ returned: 50, nextOffset: 100 });
    expect(body(second)).toContain('51. 岗位51');
    expect(body(second)).toContain('offset: 100');
    const last = await tool.execute('c', { snapshot_id: id, offset: 100, limit: 50 }, undefined);
    expect(last.details).toMatchObject({ returned: 20, truncated: false });
    expect(last.details).not.toHaveProperty('nextOffset');
    expect(body(last)).toContain('120. 岗位120');
    expect(body(last)).not.toContain('下一批调用');
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(mocks.inject).toHaveBeenCalledTimes(1);
  });

  it('先去重再分页，页面重排不会漏项或重复，35 条后可续原顺序', async () => {
    document.body.innerHTML = Array.from(
      { length: 120 },
      (_, i) => `<p>岗位${(i % 100) + 1}</p>`,
    ).join('');
    const first = await collectTool.execute('a', { selector: 'p', limit: 35 }, undefined);
    const id = snapshotId(first);
    expect(first.details).toMatchObject({ count: 120, unique: 100, nextOffset: 35 });
    document.body.replaceChildren(...Array.from(document.body.children).reverse());
    const all = [first];
    for (const offset of [35, 70]) {
      all.push(await collectTool.execute('b', { snapshot_id: id, offset, limit: 35 }, undefined));
    }
    const rows = all.flatMap((page) =>
      [...body(page).matchAll(/^\d+\. 岗位(\d+)$/gm)].map((m) => Number(m[1])),
    );
    expect(rows).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(mocks.inject).toHaveBeenCalledTimes(1);
  });

  it('会话隔离同时涵盖 collect 和 read_artifact，删除后不能恢复或重刷页面', async () => {
    const first = await collectTool.execute('a', { selector: 'p' }, undefined);
    const id = snapshotId(first);
    setReadScope('another-session');
    const other = await collectTool.execute('b', { snapshot_id: id, offset: 20 }, undefined);
    expect(other.details).toMatchObject({ code: 'snapshot_unavailable' });
    expect(body(other)).not.toContain('岗位');
    const raw = await readArtifactTool.execute('c', { id }, undefined);
    expect(raw.isError).toBe(true);
    setReadScope(session);
    await artifactStore.removeBySession(session);
    const deleted = await collectTool.execute('d', { snapshot_id: id }, undefined);
    expect(deleted.isError).toBe(true);
    expect(mocks.inject).toHaveBeenCalledTimes(1);
  });

  it('读取原文中途切换会话或搜索时原文被清理都不返回正文', async () => {
    const id = snapshotId(await collectTool.execute('a', { selector: 'p' }, undefined));
    vi.spyOn(artifactStore, 'readRange').mockImplementationOnce(async () => {
      setReadScope('other');
      return { text: '不应显示', offset: 0, hasMore: false };
    });
    const range = await readArtifactTool.execute('b', { id }, undefined);
    expect(range.isError).toBe(true);
    expect(JSON.stringify(range)).not.toContain('不应显示');
    setReadScope(session);
    vi.spyOn(artifactStore, 'search').mockResolvedValueOnce(null);
    const search = await readArtifactTool.execute(
      'c',
      { id, mode: 'search', query: '岗位' },
      undefined,
    );
    expect(search.isError).toBe(true);
  });

  it('用户只要前 5 条时，首次调用不会自动取下一批', async () => {
    const first = await tool.execute('a', { selector: 'p', limit: 5 }, undefined);
    expect(first.details).toMatchObject({ returned: 5, nextOffset: 5 });
    expect(body(first)).toContain('5. 岗位5');
    expect(body(first)).not.toContain('岗位6');
    expect(body(first)).toContain('需要更多时');
    expect(mocks.inject).toHaveBeenCalledTimes(1);
  });

  it('拒绝混用实时参数、越界和已取消的续读', async () => {
    const id = snapshotId(await collectTool.execute('a', { selector: 'p' }, undefined));
    for (const args of [
      { snapshot_id: id, offset: 120 },
      { snapshot_id: id, selector: 'p' },
      { snapshot_id: id, offset: -1 },
      { selector: 'p', offset: 0 },
    ]) {
      const result = await collectTool.execute('b', args, undefined);
      expect(result.details).toMatchObject({ code: 'invalid_batch' });
    }
    const aborted = await collectTool.execute('c', { snapshot_id: id }, AbortSignal.abort());
    expect(aborted.details).toMatchObject({ code: 'aborted' });
    expect(mocks.inject).toHaveBeenCalledTimes(1);
  });

  it('本地保存失败仍保留首批，明确警告不能续读', async () => {
    vi.spyOn(artifactStore, 'put').mockRejectedValueOnce(new Error('QuotaExceeded'));
    const first = await collectTool.execute('a', { selector: 'p', limit: 10 }, undefined);
    expect(first.details).toMatchObject({ snapshotFailed: true, returned: 10, truncated: true });
    expect(body(first)).toContain('剩余记录未保存');
    expect(body(first)).not.toContain('snapshot_id');
    expect(body(first)).toContain('10. 岗位10');
  });

  it('没有超出单批时不保存额外快照', async () => {
    document.body.innerHTML = '<p>岗位1</p>';
    const first = await collectTool.execute('a', { selector: 'p' }, undefined);
    expect(first.details).not.toHaveProperty('snapshotId');
    expect(await artifactStore.listBySession(session)).toHaveLength(0);
  });
});
