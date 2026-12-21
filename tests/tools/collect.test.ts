import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollectSuccess } from '@/lib/page/collect';
import { collectTool } from '@/lib/tools/collect';
import { formatCollectForModel } from '@/lib/tools/collect-format';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  executeScript: vi.fn(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    tabs: { query: mocks.query },
    scripting: { executeScript: mocks.executeScript },
  },
}));

const success: CollectSuccess = {
  ok: true,
  title: '评论列表',
  url: 'https://example.com/list',
  selector: '.item',
  count: 3,
  unique: 3,
  returned: 2,
  truncated: true,
  scan_truncated: false,
  duration_ms: 12,
  items: [
    { text: '第一条', href: null },
    { text: '第二条', href: 'https://example.com/p/2' },
  ],
};

function tab(url = 'https://example.com/list') {
  return { id: 9, active: true, windowId: 1, url };
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  const first = result.content[0];
  return first?.type === 'text' ? (first.text ?? '') : '';
}

beforeEach(() => {
  mocks.query.mockReset();
  mocks.executeScript.mockReset();
});

describe('collect 工具契约', () => {
  it('描述写明只读、先找选择器、不要读整页', () => {
    expect(collectTool.name).toBe('collect');
    expect(collectTool.executionMode).toBe('sequential');
    expect(collectTool.replay).toBe('safe');
    expect(collectTool.description).toContain('只读');
    expect(collectTool.description).toContain('先用 inspect');
    expect(collectTool.description).toContain('单篇文章');
  });

  it('成功时返回条数和样本，并把请求原样传给页面', async () => {
    mocks.query.mockResolvedValue([tab()]);
    mocks.executeScript.mockResolvedValue([{ frameId: 0, result: success }]);

    const result = await collectTool.execute('call-1', { selector: '.item' }, undefined);

    expect(result.isError).not.toBe(true);
    expect(textOf(result)).toContain('共 3 个匹配（去重后 3 条）');
    expect(result.details).toMatchObject({
      count: 3,
      unique: 3,
      returned: 2,
      truncated: true,
    });
    if ('sample' in result.details) {
      expect(result.details.sample[0]).toEqual({ text: '第一条', href: null });
    }
    expect(mocks.executeScript.mock.calls[0]?.[0]).toMatchObject({
      target: { tabId: 9 },
      args: [{ selector: '.item' }],
    });
  });

  it('页面侧失败时返回可行动的下一步', async () => {
    mocks.query.mockResolvedValue([tab()]);
    mocks.executeScript.mockResolvedValue([
      {
        frameId: 0,
        result: {
          ok: false,
          code: 'not_found',
          message: '页面里没有匹配「.item」的元素。',
          title: '',
          url: '',
          count: 0,
        },
      },
    ]);

    const result = await collectTool.execute('call-2', { selector: '.item' }, undefined);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('下一步：');
    expect(result.details).toMatchObject({ code: 'not_found' });
  });

  it('没有 selector 也没有 ref 时不注入', async () => {
    const result = await collectTool.execute('call-0', {}, undefined);

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'selector_invalid' });
    expect(mocks.executeScript).not.toHaveBeenCalled();
  });

  it('ref 目标原样传给页面', async () => {
    mocks.query.mockResolvedValue([tab()]);
    mocks.executeScript.mockResolvedValue([{ frameId: 0, result: success }]);

    const result = await collectTool.execute('call-7', { ref: 'e5' }, undefined);

    expect(result.isError).not.toBe(true);
    expect(mocks.executeScript.mock.calls[0]?.[0]).toMatchObject({ args: [{ ref: 'e5' }] });
  });

  it('没有活动标签页时不注入', async () => {
    mocks.query.mockResolvedValue([]);

    const result = await collectTool.execute('call-3', { selector: '.item' }, undefined);

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'no_tab' });
    expect(mocks.executeScript).not.toHaveBeenCalled();
  });

  it('浏览器内部页和 PDF 不走注入', async () => {
    mocks.query.mockResolvedValue([tab('chrome://settings')]);
    const internal = await collectTool.execute('call-4', { selector: '.item' }, undefined);
    expect(internal.details).toMatchObject({ code: 'unsupported_page' });

    mocks.query.mockResolvedValue([tab('https://example.com/report.pdf')]);
    const pdf = await collectTool.execute('call-5', { selector: '.item' }, undefined);
    expect(pdf.details).toMatchObject({ code: 'unsupported_page' });
    expect(mocks.executeScript).not.toHaveBeenCalled();
  });

  it('用户停止后不再注入', async () => {
    const result = await collectTool.execute('call-6', { selector: '.item' }, AbortSignal.abort());

    expect(result.details).toMatchObject({ code: 'aborted' });
    expect(mocks.query).not.toHaveBeenCalled();
  });
});

describe('formatCollectForModel', () => {
  it('默认字段直接显示文本和链接', () => {
    const text = formatCollectForModel(success);

    expect(text).toContain('1. 第一条');
    expect(text).toContain('2. 第二条 · https://example.com/p/2');
    expect(text).toContain('还有 1 条未返回');
    expect(text).toContain('【内容结束】');
  });

  it('自定义字段带字段名，scan_truncated 有提示', () => {
    const text = formatCollectForModel({
      ...success,
      scan_truncated: true,
      truncated: false,
      items: [{ author: '作者A', text: '评论内容', likes: null }],
      unique: 1,
      returned: 1,
    });

    expect(text).toContain('author：作者A');
    expect(text).toContain('text：评论内容');
    expect(text).not.toContain('likes：');
    expect(text).toContain('扫描在 2 秒预算内提前停止');
  });

  it('因轮次用尽而停止时告知不完整，不误报还有 0 条', () => {
    const text = formatCollectForModel({
      ...success,
      unique: 2,
      scan_truncated: true,
      scroll: {
        rounds: 40,
        at_bottom: false,
        end_marker: null,
        height: 12345,
        stopped_by: 'rounds',
      },
    });
    expect(text).toContain('未确认到底');
    expect(text).toContain('结果可能不完整');
    expect(text).not.toContain('还有 0 条');
  });
});

describe('collect 工具滚动', () => {
  it('带 scroll 时将滚动与采集交给同一次页面注入', async () => {
    mocks.query.mockResolvedValue([tab()]);
    mocks.executeScript.mockResolvedValueOnce([
      {
        frameId: 0,
        result: {
          ...success,
          scroll: {
            rounds: 2,
            at_bottom: true,
            end_marker: '暂时没有更多评论',
            height: 1200,
            stopped_by: 'end',
          },
        },
      },
    ]);

    const result = await collectTool.execute(
      'call-8',
      { selector: '.item', scroll: { to: 'bottom', container: '#list' } },
      undefined,
    );

    expect(result.isError).not.toBe(true);
    expect(mocks.executeScript).toHaveBeenCalledTimes(1);
    expect(mocks.executeScript.mock.calls[0]?.[0].args).toEqual([
      { selector: '.item', scroll: { container: '#list' } },
    ]);
    expect(textOf(result)).toContain('实际观察');
    expect(result.details).toMatchObject({ scroll: { rounds: 2, at_bottom: true } });
    expect(textOf(result)).toContain('滚动：2 轮');
  });

  it('传递逐屏和数量限制参数，续读不能触发滚动', async () => {
    mocks.query.mockResolvedValue([tab()]);
    mocks.executeScript.mockResolvedValue([{ frameId: 0, result: success }]);
    await collectTool.execute(
      'next',
      { selector: '.item', viewport_only: true, scroll: { to: 'next' } },
      undefined,
    );
    expect(mocks.executeScript.mock.calls[0]?.[0].args[0]).toMatchObject({
      viewportOnly: true,
      scroll: { to: 'next' },
    });
    await collectTool.execute(
      'cap',
      { selector: '.item', max_new_items: 7, scroll: { to: 'bottom', max_rounds: 2 } },
      undefined,
    );
    expect(mocks.executeScript.mock.calls[1]?.[0].args[0]).toMatchObject({
      maxNewItems: 7,
      scroll: { maxRounds: 2 },
    });
    expect(
      (await collectTool.execute('bad', { snapshot_id: 'id', viewport_only: true }, undefined))
        .isError,
    ).toBe(true);
    expect(
      (await collectTool.execute('bad', { selector: '.item', max_new_items: 1 }, undefined))
        .isError,
    ).toBe(true);
    expect(mocks.executeScript).toHaveBeenCalledTimes(2);
  });

  it('滚动容器不可用时直接报错，不继续采集', async () => {
    mocks.query.mockResolvedValue([tab()]);
    mocks.executeScript.mockResolvedValueOnce([
      {
        frameId: 0,
        result: { ok: false, code: 'no_scroll', message: '这个容器不可滚动。' },
      },
    ]);

    const result = await collectTool.execute(
      'call-9',
      { selector: '.item', scroll: { to: 'bottom', container: '#list' } },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'no_scroll' });
    expect(mocks.executeScript).toHaveBeenCalledTimes(1);
  });

  it('滚动途中用户停止：向页面注入停止令牌并返回已取消', async () => {
    mocks.query.mockResolvedValue([tab()]);
    let releaseInject: (value: unknown) => void = () => undefined;
    const pendingInject = new Promise((resolve) => {
      releaseInject = resolve;
    });
    mocks.executeScript
      .mockImplementationOnce(() => pendingInject)
      .mockResolvedValueOnce([{ frameId: 0, result: undefined }]);
    const controller = new AbortController();
    const running = collectTool.execute(
      'call-10',
      { selector: '.item', scroll: { to: 'bottom', container: '#list' } },
      controller.signal,
    );
    await vi.waitFor(() => expect(mocks.executeScript).toHaveBeenCalledTimes(1));
    const request = mocks.executeScript.mock.calls[0]?.[0].args?.[0] as
      | { abortToken?: string }
      | undefined;
    expect(typeof request?.abortToken).toBe('string');

    controller.abort();
    expect(mocks.executeScript).toHaveBeenCalledTimes(2);
    expect(mocks.executeScript.mock.calls[1]?.[0].args).toEqual([request?.abortToken]);

    releaseInject([{ frameId: 0, result: success }]);
    const result = await running;
    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'aborted' });
    expect(textOf(result)).toContain('已取消');
  });
});
