import { describe, expect, it, vi } from 'vitest';
import { TOOL_GATES } from '@/lib/agent/permission-gate';

vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async () => ({}), set: async () => undefined } },
    bookmarks: {
      get: async (ids: string[]) => {
        if (ids.includes('404')) throw new Error('No bookmark with id: 404');
        return ids.map((id) => ({ id, title: `书签 ${id}` }));
      },
    },
    downloads: {
      search: async () => [{ id: 42, filename: 'C:\\Users\\me\\a.pdf' }],
    },
    windows: {
      get: async () => ({ id: 3, tabs: [{}, {}] }),
    },
  },
}));

const gate = TOOL_GATES.find((candidate) => candidate.toolName === 'chrome_api');

function requirementOf(namespace: string, method: string, args?: unknown[]) {
  return gate?.resolve({ namespace, method, ...(args ? { args } : {}) }, null);
}

describe('chrome_api 门禁', () => {
  it('读操作不弹确认', async () => {
    expect(await requirementOf('bookmarks', 'getTree')).toEqual({
      requirement: null,
      target: null,
    });
    expect(await requirementOf('history', 'search', [{ text: '' }])).toEqual({
      requirement: null,
      target: null,
    });
  });

  it('删除书签时带出标题，且不提供「始终允许」', async () => {
    const resolution = await requirementOf('bookmarks', 'remove', [['12']]);
    expect(resolution?.requirement?.title).toContain('书签 12');
    expect(resolution?.requirement?.grant).toBeNull();
  });

  it('关闭窗口说明里面有几个标签页', async () => {
    const resolution = await requirementOf('windows', 'remove', [3]);
    expect(resolution?.requirement?.reason).toContain('2 个标签页');
  });

  it('取消下载带出文件名', async () => {
    const resolution = await requirementOf('downloads', 'cancel', [42]);
    expect(resolution?.requirement?.title).toContain('a.pdf');
  });

  it('批量写操作按方法汇总，只弹一次', async () => {
    const resolution = await requirementOf('bookmarks', 'batch', [
      {
        ops: [
          { method: 'create', args: [{ parentId: '1', title: '新文件夹' }] },
          { method: 'move', args: [['1'], { parentId: '24' }] },
          { method: 'move', args: [['2'], { parentId: '24' }] },
        ],
      },
    ]);
    expect(resolution?.requirement?.title).toContain('3 个写操作');
    expect(resolution?.requirement?.reason).toContain('移动书签 2 项');
  });

  it('目标已不存在时不弹卡片，交给工具报 not_found', async () => {
    expect(await requirementOf('bookmarks', 'remove', [['404']])).toEqual({
      requirement: null,
      target: null,
    });
  });

  it('命名空间不合法时不拦', async () => {
    expect(await requirementOf('cookies', 'getAll')).toEqual({ requirement: null, target: null });
  });
});
