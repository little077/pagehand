import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chromeApiTool } from '@/lib/tools/chrome-api';
import { formatReadResult } from '@/lib/tools/chrome-api-format';
import { type ChromeMethodSpec, methodSpec, validateCall } from '@/lib/tools/chrome-api-whitelist';

const state = vi.hoisted(() => ({ permission: true }));

const tree = [
  {
    id: '0',
    title: '',
    children: [
      {
        id: '1',
        title: '书签栏',
        children: [
          {
            id: '10',
            title: 'Agent 资料',
            children: [{ id: '11', title: 'LangChain', url: 'https://js.langchain.com' }],
          },
          { id: '12', title: 'Hacker News', url: 'https://news.ycombinator.com' },
        ],
      },
    ],
  },
];

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: { contains: async () => state.permission },
    bookmarks: {
      getTree: async () => tree,
      get: async (ids: string[]) => ids.map((id) => ({ id, title: `书签 ${id}` })),
      create: async () => ({ id: '99', parentId: '1', title: '新文件夹' }),
      remove: async () => undefined,
    },
    history: {
      search: async () => [
        { url: 'https://a.example', title: 'A 页面', lastVisitTime: 1767225600000, visitCount: 3 },
        { url: 'https://b.example', title: 'B 页面', lastVisitTime: 1767225600000 },
      ],
    },
  },
}));

function textOf(result: { content: unknown[] }): string {
  return (result.content[0] as { text: string }).text;
}

beforeEach(() => {
  state.permission = true;
});

describe('chrome_api 白名单与参数校验', () => {
  it('拒绝原型污染与继承属性', () => {
    expect(validateCall('__proto__', 'get', [])).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(validateCall('constructor', 'get', [])).toMatchObject({
      ok: false,
      code: 'not_allowed',
    });
    expect(validateCall('bookmarks', 'constructor', [])).toMatchObject({
      ok: false,
      code: 'not_allowed',
    });
    expect(validateCall('bookmarks', 'toString', [])).toMatchObject({
      ok: false,
      code: 'not_allowed',
    });
  });

  it('未知命名空间列出支持的项', () => {
    const result = validateCall('cookies', 'getAll', []);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toContain('bookmarks');
  });

  it('未知方法列出现有方法', () => {
    const result = validateCall('bookmarks', 'deleteAll', []);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toContain('getTree');
  });

  it('参数个数不对时说清期望几个', () => {
    const result = validateCall('windows', 'get', []);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toContain('1～2 个');
  });

  it('第一个参数类型不对时说清收到什么', () => {
    const result = validateCall('downloads', 'cancel', ['42']);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toContain('数字');
  });

  it('batch 只做写方法，且不接受读方法', () => {
    const result = validateCall('bookmarks', 'batch', [{ ops: [{ method: 'getTree' }] }]);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toContain('读方法');
  });

  it('batch 最多 50 个操作', () => {
    const ops = Array.from({ length: 51 }, () => ({
      method: 'update',
      args: ['1', { title: 'x' }],
    }));
    const result = validateCall('bookmarks', 'batch', [{ ops }]);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toContain('50');
  });

  it('batch 逐条校验内层参数', () => {
    const result = validateCall('bookmarks', 'batch', [
      { ops: [{ method: 'move', args: [['12'], { parentId: '24' }] }] },
    ]);
    expect(result.ok).toBe(true);
  });
});

describe('chrome_api 结果格式化', () => {
  const spec = methodSpec('bookmarks', 'getTree') as ChromeMethodSpec;

  it('书签树带 id、缩进与文件夹子项数', () => {
    const formatted = formatReadResult('bookmarks', 'getTree', tree, spec);
    expect(formatted.text).toContain('[1] 书签栏 (2 项)');
    expect(formatted.text).toContain('  [10] Agent 资料 (1 项)');
    expect(formatted.text).toContain('    [11] LangChain — https://js.langchain.com');
    expect(formatted.truncated).toBe(false);
  });

  it('超过节点上限时截断并说明怎么收窄', () => {
    const formatted = formatReadResult('bookmarks', 'getTree', tree, { ...spec, limit: 2 });
    expect(formatted.truncated).toBe(true);
    expect(formatted.text).toContain('已截断');
    expect(formatted.count).toBe(5);
  });

  it('历史结果压成一行一条，带时间和访问次数', () => {
    const historySpec = methodSpec('history', 'search') as ChromeMethodSpec;
    const formatted = formatReadResult(
      'history',
      'search',
      [{ url: 'https://a.example', title: 'A 页面', lastVisitTime: 1767225600000, visitCount: 3 }],
      historySpec,
    );
    expect(formatted.text).toContain('A 页面');
    expect(formatted.text).toContain('3 次');
  });
});

describe('chrome_api 执行', () => {
  it('help/list 列出全部命名空间', async () => {
    const result = await chromeApiTool.execute(
      'call-help',
      { namespace: 'help', method: 'list' },
      undefined,
    );
    expect(textOf(result)).toContain('bookmarks');
    expect(textOf(result)).toContain('batch');
  });

  it('help/bookmarks 给出签名与示例', async () => {
    const result = await chromeApiTool.execute(
      'call-help-ns',
      { namespace: 'help', method: 'bookmarks' },
      undefined,
    );
    expect(textOf(result)).toContain('remove(idOrIdList)');
    expect(textOf(result)).toContain('示例');
  });

  it('校验失败时回 not_allowed，不碰浏览器 API', async () => {
    const result = await chromeApiTool.execute(
      'call-bad',
      { namespace: 'bookmarks', method: 'nope' },
      undefined,
    );
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('not_allowed');
  });

  it('没有权限时提示去授权，而不是报错堆栈', async () => {
    state.permission = false;
    const result = await chromeApiTool.execute(
      'call-perm',
      { namespace: 'bookmarks', method: 'getTree' },
      undefined,
    );
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('permission_missing');
    expect(textOf(result)).toContain('允许');
  });

  it('读书签树返回带 id 的可操作文本', async () => {
    const result = await chromeApiTool.execute(
      'call-tree',
      { namespace: 'bookmarks', method: 'getTree' },
      undefined,
    );
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain('[11] LangChain');
    expect(result.details.summary).toBe('读取书签 · 5 项');
  });

  it('当前浏览器没有该 API 时回 unsupported', async () => {
    const result = await chromeApiTool.execute(
      'call-unsupported',
      { namespace: 'sessions', method: 'getRecentlyClosed' },
      undefined,
    );
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('unsupported');
  });

  it('批量写操作汇总成功数与失败项', async () => {
    const result = await chromeApiTool.execute(
      'call-batch',
      {
        namespace: 'bookmarks',
        method: 'batch',
        args: [
          {
            ops: [
              { method: 'create', args: [{ parentId: '1', title: '新文件夹' }] },
              { method: 'remove', args: ['12'] },
            ],
          },
        ],
      },
      undefined,
    );
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain('成功 2 / 2');
    expect(result.details.summary).toBe('批量完成 2/2');
  });
});
