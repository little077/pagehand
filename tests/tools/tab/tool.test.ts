import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Browser, browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { InteractionBridge } from '@/lib/agent/interactions';
import { evaluateToolGate } from '@/lib/agent/permission-gate';
import { clearToolTargets } from '@/lib/agent/tool-targets';
import { invalidateInspectCache } from '@/lib/tools/inspect';
import { tabTool } from '@/lib/tools/tab';

vi.mock('@/lib/tools/inspect', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tools/inspect')>();
  return { ...actual, invalidateInspectCache: vi.fn() };
});

function tab(overrides: Partial<Browser.tabs.Tab> = {}): Browser.tabs.Tab {
  return {
    id: 7,
    windowId: 1,
    active: false,
    title: '示例页面',
    url: 'https://example.com/',
    status: 'complete',
    ...overrides,
  } as Browser.tabs.Tab;
}

async function flushPromises(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

async function bindTabTarget(toolCallId: string, args: unknown): Promise<void> {
  const bridge = { request: vi.fn() } as unknown as InteractionBridge;
  await evaluateToolGate({ toolName: 'tab', toolCallId, args }, bridge);
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  clearToolTargets();
  vi.mocked(invalidateInspectCache).mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  clearToolTargets();
  vi.useRealTimers();
});

describe('tab 工具契约', () => {
  it('有副作用，禁止 replay，并强制顺序执行', () => {
    expect(tabTool.name).toBe('tab');
    expect(tabTool.replay).toBe('never');
    expect(tabTool.executionMode).toBe('sequential');
  });

  it('工具描述写明只负责换页面和地址来源约束', () => {
    expect(tabTool.description).toContain('不读正文');
    expect(tabTool.description).toContain('不关闭标签页');
    expect(tabTool.description).toContain('不要猜');
  });
});

describe('tab open', () => {
  it('默认后台打开，并立即识别已经加载完成的页面', async () => {
    const created = tab();
    const create = vi.spyOn(browser.tabs, 'create').mockResolvedValue(created as never);
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(created as never);

    const result = await tabTool.execute(
      'call-open',
      { action: 'open', url: created.url },
      undefined,
    );

    expect(create).toHaveBeenCalledWith({ url: 'https://example.com/', active: false });
    expect(result.isError).not.toBe(true);
    expect(result.details).toMatchObject({
      action: 'open',
      tab_id: 7,
      active: false,
      navigation: 'complete',
    });
  });

  it('可以指定窗口并立即激活新标签页', async () => {
    const created = tab({ id: 8, windowId: 2, active: true });
    vi.spyOn(browser.windows, 'get').mockResolvedValue({ id: 2 } as never);
    const create = vi.spyOn(browser.tabs, 'create').mockResolvedValue(created as never);
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(created as never);

    const result = await tabTool.execute(
      'call-open-active',
      { action: 'open', url: created.url, window_id: 2, active: true },
      undefined,
    );

    expect(create).toHaveBeenCalledWith({ url: created.url, active: true, windowId: 2 });
    expect(result.details).toMatchObject({ window_id: 2, active: true });
  });

  it.each(['javascript:alert(1)', 'file:///tmp/a', 'chrome://extensions', 'data:text/html,a'])(
    '拒绝非 http/https 地址：%s',
    async (url) => {
      const create = vi.spyOn(browser.tabs, 'create');

      const result = await tabTool.execute('call-scheme', { action: 'open', url }, undefined);

      expect(result.isError).toBe(true);
      expect(result.details).toMatchObject({ code: 'unsupported_scheme' });
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('目标窗口不存在时不创建标签页', async () => {
    vi.spyOn(browser.windows, 'get').mockRejectedValue(new Error('No window'));
    const create = vi.spyOn(browser.tabs, 'create');

    const result = await tabTool.execute(
      'call-window',
      { action: 'open', url: 'https://example.com/', window_id: 99 },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'window_gone' });
    expect(create).not.toHaveBeenCalled();
  });

  it('不等待加载时返回 skipped，不注册导航监听器', async () => {
    const created = tab({ status: 'loading' });
    vi.spyOn(browser.tabs, 'create').mockResolvedValue(created as never);
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(created as never);

    const result = await tabTool.execute(
      'call-no-wait',
      { action: 'open', url: created.url, wait: false },
      undefined,
    );

    expect(result.details).toMatchObject({ navigation: 'skipped', status: 'loading' });
    expect(browser.tabs.onUpdated.hasListeners()).toBe(false);
    expect(browser.tabs.onRemoved.hasListeners()).toBe(false);
  });

  it('不等待加载时标签页已关闭，仍返回 closed', async () => {
    const created = tab({ status: 'loading' });
    vi.spyOn(browser.tabs, 'create').mockResolvedValue(created as never);
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(undefined as never);

    const result = await tabTool.execute(
      'call-no-wait-closed',
      { action: 'open', url: created.url, wait: false },
      undefined,
    );

    expect(result.details).toMatchObject({ navigation: 'closed' });
    expect(result.content[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining('list_tabs'),
    });
  });
});

describe('tab switch/reload', () => {
  it('切换后激活标签页、聚焦窗口并使 inspect 缓存失效', async () => {
    const target = tab();
    const active = tab({ active: true });
    vi.spyOn(browser.tabs, 'get')
      .mockResolvedValueOnce(target as never)
      .mockResolvedValueOnce(target as never)
      .mockResolvedValueOnce(active as never);
    vi.spyOn(browser.windows, 'getLastFocused').mockResolvedValue({ id: 1 } as never);
    const update = vi.spyOn(browser.tabs, 'update').mockResolvedValue(active as never);
    const focus = vi.spyOn(browser.windows, 'update').mockResolvedValue({ id: 1 } as never);

    await bindTabTarget('call-switch', { action: 'switch', tab_id: 7 });
    const result = await tabTool.execute('call-switch', { action: 'switch', tab_id: 7 }, undefined);

    expect(update).toHaveBeenCalledWith(7, { active: true });
    expect(focus).toHaveBeenCalledWith(1, { focused: true });
    expect(invalidateInspectCache).toHaveBeenCalledWith(7);
    expect(result.details).toMatchObject({
      action: 'switch',
      active: true,
      focused: true,
      navigation: 'skipped',
    });
  });

  it('窗口聚焦失败不影响已经完成的标签页切换', async () => {
    const target = tab();
    const active = tab({ active: true });
    vi.spyOn(browser.tabs, 'get')
      .mockResolvedValueOnce(target as never)
      .mockResolvedValueOnce(target as never)
      .mockResolvedValueOnce(active as never);
    vi.spyOn(browser.windows, 'getLastFocused').mockResolvedValue({ id: 1 } as never);
    vi.spyOn(browser.tabs, 'update').mockResolvedValue(active as never);
    vi.spyOn(browser.windows, 'update').mockRejectedValue(new Error('focus failed'));

    await bindTabTarget('call-focus', { action: 'switch', tab_id: 7 });
    const result = await tabTool.execute('call-focus', { action: 'switch', tab_id: 7 }, undefined);

    expect(result.isError).not.toBe(true);
    expect(result.details).toMatchObject({ action: 'switch', focused: false });
    expect(result.content[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining('未能获得焦点'),
    });
  });

  it('刷新前先监听导航，并传递强制缓存参数、使 inspect 缓存失效', async () => {
    const target = tab({ status: 'loading' });
    const complete = tab({ status: 'complete' });
    vi.spyOn(browser.tabs, 'get')
      .mockResolvedValueOnce(target as never)
      .mockResolvedValueOnce(target as never)
      .mockResolvedValueOnce(complete as never);
    let listeningDuringReload = false;
    const reload = vi.spyOn(browser.tabs, 'reload').mockImplementation(async () => {
      listeningDuringReload = browser.tabs.onUpdated.hasListeners();
      await fakeBrowser.tabs.onUpdated.trigger(7, { status: 'loading' }, target);
      return undefined;
    });

    await bindTabTarget('call-reload', { action: 'reload', tab_id: 7 });
    const result = await tabTool.execute(
      'call-reload',
      { action: 'reload', tab_id: 7, bypass_cache: true },
      undefined,
    );

    expect(listeningDuringReload).toBe(true);
    expect(reload).toHaveBeenCalledWith(7, { bypassCache: true });
    expect(invalidateInspectCache).toHaveBeenCalledWith(7);
    expect(result.details).toMatchObject({ action: 'reload', navigation: 'complete' });
  });

  it('刷新后没有观察到导航事件时，不把旧 complete 状态当成加载完成', async () => {
    const previous = tab({ status: 'complete' });
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(previous as never);
    vi.spyOn(browser.tabs, 'reload').mockResolvedValue(undefined as never);

    await bindTabTarget('call-reload-stale-complete', { action: 'reload', tab_id: 7 });
    const pending = tabTool.execute(
      'call-reload-stale-complete',
      { action: 'reload', tab_id: 7, timeout_ms: 1000 },
      undefined,
    );
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1000);
    const result = await pending;

    expect(result.isError).not.toBe(true);
    expect(result.details).toMatchObject({ action: 'reload', navigation: 'timeout' });
  });

  it('标签页不存在时返回 no_tab，不执行刷新', async () => {
    vi.spyOn(browser.tabs, 'get').mockRejectedValue(new Error('No tab with id: 99'));
    const reload = vi.spyOn(browser.tabs, 'reload');

    const result = await tabTool.execute(
      'call-missing',
      { action: 'reload', tab_id: 99 },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'no_tab' });
    expect(reload).not.toHaveBeenCalled();
  });

  it('切换前标签页已经关闭时返回 no_tab', async () => {
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(undefined as never);
    const update = vi.spyOn(browser.tabs, 'update');

    const result = await tabTool.execute('call-gone', { action: 'switch', tab_id: 99 }, undefined);

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'no_tab' });
    expect(update).not.toHaveBeenCalled();
  });

  it('拒绝切换到浏览器内部页', async () => {
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(
      tab({ url: 'chrome://extensions/', status: 'complete' }) as never,
    );
    const update = vi.spyOn(browser.tabs, 'update');

    const result = await tabTool.execute(
      'call-internal',
      { action: 'switch', tab_id: 7 },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'unsupported_scheme' });
    expect(update).not.toHaveBeenCalled();
  });

  it('授权后标签页换了站点会拒绝刷新', async () => {
    const authorized = tab({ url: 'https://a.example/' });
    const changed = tab({ url: 'https://b.example/' });
    vi.spyOn(browser.tabs, 'get')
      .mockResolvedValueOnce(authorized as never)
      .mockResolvedValueOnce(changed as never);
    const reload = vi.spyOn(browser.tabs, 'reload');

    await bindTabTarget('call-target-changed', { action: 'reload', tab_id: 7 });
    const result = await tabTool.execute(
      'call-target-changed',
      { action: 'reload', tab_id: 7 },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'permission_target_mismatch' });
    expect(reload).not.toHaveBeenCalled();
  });

  it('授权后标签页换了窗口会拒绝刷新', async () => {
    const authorized = tab({ windowId: 1 });
    const changed = tab({ windowId: 2 });
    vi.spyOn(browser.tabs, 'get')
      .mockResolvedValueOnce(authorized as never)
      .mockResolvedValueOnce(changed as never);
    const reload = vi.spyOn(browser.tabs, 'reload');

    await bindTabTarget('call-window-changed', { action: 'reload', tab_id: 7 });
    const result = await tabTool.execute(
      'call-window-changed',
      { action: 'reload', tab_id: 7 },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'permission_target_mismatch' });
    expect(reload).not.toHaveBeenCalled();
  });

  it('没有经过门禁的写操作不会直接执行', async () => {
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(tab() as never);
    const update = vi.spyOn(browser.tabs, 'update');

    const result = await tabTool.execute(
      'call-unbound',
      { action: 'switch', tab_id: 7 },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'permission_target_missing' });
    expect(update).not.toHaveBeenCalled();
  });
});

describe('tab 等待加载', () => {
  it('监听加载完成事件并清理所有监听器', async () => {
    const loading = tab({ status: 'loading' });
    const complete = tab({ status: 'complete' });
    vi.spyOn(browser.tabs, 'create').mockResolvedValue(loading as never);
    vi.spyOn(browser.tabs, 'get')
      .mockResolvedValueOnce(loading as never)
      .mockResolvedValueOnce(complete as never);

    const pending = tabTool.execute(
      'call-event',
      { action: 'open', url: loading.url, timeout_ms: 1000 },
      undefined,
    );
    await flushPromises();
    expect(browser.tabs.onUpdated.hasListeners()).toBe(true);

    await fakeBrowser.tabs.onUpdated.trigger(7, { status: 'complete' }, complete);
    const result = await pending;

    expect(result.details).toMatchObject({ navigation: 'complete', status: 'complete' });
    expect(browser.tabs.onUpdated.hasListeners()).toBe(false);
    expect(browser.tabs.onRemoved.hasListeners()).toBe(false);
  });

  it('超时返回成功导航状态，不重复执行打开动作', async () => {
    const loading = tab({ status: 'loading' });
    const create = vi.spyOn(browser.tabs, 'create').mockResolvedValue(loading as never);
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(loading as never);

    const pending = tabTool.execute(
      'call-timeout',
      { action: 'open', url: loading.url, timeout_ms: 1000 },
      undefined,
    );
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1000);
    const result = await pending;

    expect(result.isError).not.toBe(true);
    expect(result.details).toMatchObject({ navigation: 'timeout', status: 'loading' });
    expect(result.content[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining('不要重复执行同一动作'),
    });
    expect(create).toHaveBeenCalledOnce();
    expect(browser.tabs.onUpdated.hasListeners()).toBe(false);
    expect(browser.tabs.onRemoved.hasListeners()).toBe(false);
  });

  it('等待期间标签页被关闭时返回 closed', async () => {
    const loading = tab({ status: 'loading' });
    vi.spyOn(browser.tabs, 'create').mockResolvedValue(loading as never);
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(loading as never);

    const pending = tabTool.execute(
      'call-closed',
      { action: 'open', url: loading.url, timeout_ms: 1000 },
      undefined,
    );
    await flushPromises();
    await fakeBrowser.tabs.onRemoved.trigger(7, { isWindowClosing: false, windowId: 1 });
    const result = await pending;

    expect(result.isError).not.toBe(true);
    expect(result.details).toMatchObject({ navigation: 'closed', status: 'unknown' });
    expect(result.content[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining('list_tabs'),
    });
  });

  it('AbortSignal 取消等待并清理监听器', async () => {
    const loading = tab({ status: 'loading' });
    vi.spyOn(browser.tabs, 'create').mockResolvedValue(loading as never);
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(loading as never);
    const controller = new AbortController();

    const pending = tabTool.execute(
      'call-abort',
      { action: 'open', url: loading.url, timeout_ms: 1000 },
      controller.signal,
    );
    await flushPromises();
    controller.abort();
    const result = await pending;

    expect(result.details).toMatchObject({ navigation: 'aborted' });
    expect(browser.tabs.onUpdated.hasListeners()).toBe(false);
    expect(browser.tabs.onRemoved.hasListeners()).toBe(false);
  });

  it('调用前已经取消时不创建标签页', async () => {
    const create = vi.spyOn(browser.tabs, 'create');
    const controller = new AbortController();
    controller.abort();

    const result = await tabTool.execute(
      'call-cancelled',
      { action: 'open', url: 'https://example.com/' },
      controller.signal,
    );

    expect(result.isError).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('tab open 同站点标签页上限', () => {
  it('同一站点已有 2 个标签页时拒绝新开，并提示复用 / 当前页点列表项', async () => {
    vi.spyOn(browser.tabs, 'query').mockResolvedValue([
      tab({ id: 1, url: 'https://www.zhipin.com/web/geek/jobs?query=a' }),
      tab({ id: 2, url: 'https://www.zhipin.com/job_detail/xyz.html' }),
      tab({ id: 3, url: 'https://other.example.com/page' }),
    ] as never);
    const create = vi.spyOn(browser.tabs, 'create');

    const result = await tabTool.execute(
      'call-cap',
      { action: 'open', url: 'https://www.zhipin.com/job_detail/abc.html' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'too_many_tabs' });
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain('已经有 2 个 https://www.zhipin.com 的标签页');
    expect(text).toContain('list_tabs');
    expect(text).toContain('点击列表项');
    expect(create).not.toHaveBeenCalled();
  });

  it('同站点只有 1 个标签页时仍允许再开一个；不同站点不受影响', async () => {
    vi.spyOn(browser.tabs, 'query').mockResolvedValue([
      tab({ id: 1, url: 'https://www.zhipin.com/web/geek/jobs' }),
      tab({ id: 2, url: 'https://other.example.com/a' }),
      tab({ id: 3, url: 'https://other.example.com/b' }),
    ] as never);
    const created = tab({ id: 9, url: 'https://www.zhipin.com/job_detail/abc.html' });
    const create = vi.spyOn(browser.tabs, 'create').mockResolvedValue(created as never);
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(created as never);

    const result = await tabTool.execute(
      'call-room',
      { action: 'open', url: created.url },
      undefined,
    );

    expect(result.isError).not.toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('查询标签页失败时不拦新开（上限只是保护，不是故障点）', async () => {
    vi.spyOn(browser.tabs, 'query').mockRejectedValue(new Error('no permission'));
    const created = tab({ id: 10, url: 'https://example.com/x' });
    const create = vi.spyOn(browser.tabs, 'create').mockResolvedValue(created as never);
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(created as never);

    const result = await tabTool.execute(
      'call-query-fail',
      { action: 'open', url: created.url },
      undefined,
    );

    expect(result.isError).not.toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
