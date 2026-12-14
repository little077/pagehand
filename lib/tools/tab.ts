import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { type Browser, browser } from 'wxt/browser';
import {
  assertToolTarget,
  toolTargetErrorMessage,
  toolTargetOfTab,
} from '@/lib/agent/tool-targets';
import { errorMessage } from './errors';
import { invalidateInspectCache } from './inspect';
import {
  formatTabForModel,
  type TabAction,
  type TabDetails,
  type TabErrorCode,
  type TabNavigation,
  type TabSuccessDetails,
} from './tab-format';

const parameters = Type.Object({
  action: Type.Union([Type.Literal('open'), Type.Literal('switch'), Type.Literal('reload')], {
    description: 'open 打开网页，switch 切换到已有标签页，reload 刷新标签页。',
  }),
  url: Type.Optional(
    Type.String({
      description: 'open 的 http/https 地址，必须来自用户、当前页面链接或工具结果，不要凭空猜。',
      maxLength: 2048,
    }),
  ),
  tab_id: Type.Optional(
    Type.Number({
      description:
        'switch/reload 的目标标签页 id，必须来自 list_tabs、read_page 或上一次 tab 返回。',
      minimum: 0,
    }),
  ),
  window_id: Type.Optional(
    Type.Number({
      description: 'open 时指定目标窗口 id；省略则使用当前窗口。',
      minimum: 0,
    }),
  ),
  active: Type.Optional(
    Type.Boolean({
      description: 'open 时是否立即切到新标签页，默认 false 在后台打开。',
    }),
  ),
  wait: Type.Optional(
    Type.Boolean({
      description: '是否等待页面加载完成；open/reload 默认 true，switch 默认 false。',
    }),
  ),
  timeout_ms: Type.Optional(
    Type.Number({
      description: '加载等待上限，默认 10000 毫秒，范围 1000～30000。',
      minimum: 1000,
      maximum: 30000,
    }),
  ),
  bypass_cache: Type.Optional(
    Type.Boolean({
      description: 'reload 时是否忽略缓存，默认 false；只有用户明确要求强制刷新时才传 true。',
    }),
  ),
});

class TabToolError extends Error {
  constructor(
    message: string,
    readonly code: TabErrorCode,
  ) {
    super(message);
    this.name = 'TabToolError';
  }
}

class TabCancelled extends Error {
  constructor() {
    super('标签页操作已取消。');
    this.name = 'TabCancelled';
  }
}

interface WaitResult {
  navigation: TabNavigation;
  tab: Browser.tabs.Tab | null;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new TabCancelled();
}

function errorResult(message: string, code?: TabErrorCode): AgentToolResult<TabDetails> {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    details: code ? { error: message, code } : { error: message },
  };
}

function successResult(details: TabSuccessDetails): AgentToolResult<TabDetails> {
  return {
    content: [{ type: 'text', text: formatTabForModel(details) }],
    details,
  };
}

function requireTabId(tabId: number | undefined): number {
  if (tabId === undefined || !Number.isInteger(tabId) || tabId < 0) {
    throw new TabToolError(
      '缺少有效的 tab_id。先调用 list_tabs 或 read_page 获取标签页 id，不要猜。',
      'no_tab',
    );
  }
  return tabId;
}

function isWebUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function requireWebUrl(url: string | undefined): string {
  if (!url || url.length > 2048) {
    throw new TabToolError(
      'open 需要一个不超过 2048 字符的 http/https 地址。',
      'unsupported_scheme',
    );
  }
  if (!isWebUrl(url)) {
    throw new TabToolError(
      '这个地址格式不受支持。只允许 http/https，不要尝试其他协议。',
      'unsupported_scheme',
    );
  }
  return url;
}

/** 同一站点同时最多开这么多个标签页（已有的也算）。 */
export const SAME_ORIGIN_TAB_LIMIT = 2;

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

async function sameOriginTabCount(origin: string): Promise<number> {
  try {
    const tabs = await browser.tabs.query({});
    return tabs.filter((tab) => originOf(tab.url) === origin).length;
  } catch {
    return 0;
  }
}

/**
 * 同站点标签页上限：防止 Agent 把搜索结果里的每一条都「新开标签页」去读。
 * 反复新开同站点标签页既会弄乱用户的浏览器，也容易触发招聘/电商等站点风控；
 * 被拦住时把「为什么」和「怎么做」写清楚，让模型改用已有页面或当前页点列表项。
 */
async function assertSameOriginTabRoom(url: string): Promise<void> {
  const origin = originOf(url);
  if (!origin) return;
  const count = await sameOriginTabCount(origin);
  if (count < SAME_ORIGIN_TAB_LIMIT) return;
  throw new TabToolError(
    `浏览器里已经有 ${count} 个 ${origin} 的标签页（同一站点最多 ${SAME_ORIGIN_TAB_LIMIT} 个），这次没有新开。` +
      '下一步：先用 list_tabs 找到已有标签页并用 tab action="switch" 复用；同一站点里的下一条内容（搜索结果里的岗位详情、商品、帖子等）就在当前标签页里点击列表项读取，不要逐条新开标签页。' +
      '反复为同一站点新开标签页容易触发站点风控。',
    'too_many_tabs',
  );
}

async function findTab(tabId: number): Promise<Browser.tabs.Tab | null> {
  try {
    return (await browser.tabs.get(tabId)) ?? null;
  } catch {
    return null;
  }
}

async function requireTab(
  tabId: number | undefined,
  toolCallId: string,
): Promise<Browser.tabs.Tab> {
  const id = requireTabId(tabId);
  const tab = await findTab(id);
  if (!tab) {
    throw new TabToolError(
      `标签页 [tab_id=${id}] 不存在或已关闭。先调用 list_tabs 重新选择目标。`,
      'no_tab',
    );
  }
  if (!isWebUrl(tab.url)) {
    throw new TabToolError(
      '目标标签页不是可操作的 http/https 网页。请让用户手动处理浏览器内部页或地址不可见的页面。',
      'unsupported_scheme',
    );
  }
  const target = toolTargetOfTab(tab);
  if (!target) {
    throw new TabToolError(
      toolTargetErrorMessage('permission_target_missing'),
      'permission_target_missing',
    );
  }
  const code = assertToolTarget(toolCallId, 'tab', target);
  if (code) throw new TabToolError(toolTargetErrorMessage(code), code);
  return tab;
}

async function requireWindow(windowId: number | undefined): Promise<number | undefined> {
  if (windowId === undefined) return undefined;

  try {
    const target = await browser.windows.get(windowId);
    if (!target) throw new Error();
    return target.id;
  } catch {
    throw new TabToolError(
      `窗口 [window_id=${windowId}] 不存在。省略 window_id，使用当前窗口重试。`,
      'window_gone',
    );
  }
}

async function runForTab<T>(tabId: number, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if ((await findTab(tabId)) === null) {
      throw new TabToolError(
        `标签页 [tab_id=${tabId}] 在操作期间已关闭。先调用 list_tabs 重新选择目标。`,
        'no_tab',
      );
    }
    throw error;
  }
}

async function waitForLoad(
  tabId: number,
  timeoutMs: number,
  wait: boolean,
  signal?: AbortSignal,
  canUseCurrentComplete: () => boolean = () => true,
): Promise<WaitResult> {
  if (signal?.aborted) return { navigation: 'aborted', tab: await findTab(tabId) };
  if (!wait) {
    const tab = await findTab(tabId);
    return { navigation: tab ? 'skipped' : 'closed', tab };
  }

  return new Promise<WaitResult>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => finish('timeout'), timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(onUpdated);
      browser.tabs.onRemoved.removeListener(onRemoved);
      signal?.removeEventListener('abort', onAbort);
    };

    const finish = (navigation: TabNavigation, tab?: Browser.tabs.Tab | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (tab !== undefined) {
        resolve({ navigation, tab });
        return;
      }
      void findTab(tabId).then((current) => resolve({ navigation, tab: current }));
    };

    const check = async () => {
      const tab = await findTab(tabId);
      if (tab === null) {
        finish('closed', null);
      } else if (tab.status === 'complete' && canUseCurrentComplete()) {
        finish('complete', tab);
      }
    };

    const onUpdated = (
      updatedTabId: number,
      changeInfo: Browser.tabs.OnUpdatedInfo,
      tab: Browser.tabs.Tab,
    ) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === 'complete') {
        finish('complete', tab);
      } else {
        void check();
      }
    };

    const onRemoved = (removedTabId: number) => {
      if (removedTabId === tabId) finish('closed', null);
    };

    const onAbort = () => finish('aborted');

    browser.tabs.onUpdated.addListener(onUpdated);
    browser.tabs.onRemoved.addListener(onRemoved);
    signal?.addEventListener('abort', onAbort, { once: true });
    void check();
  });
}

function toDetails(
  action: TabAction,
  tabId: number,
  tab: Browser.tabs.Tab | null,
  navigation: TabNavigation,
  focused?: boolean,
): TabSuccessDetails {
  return {
    action,
    tab_id: tabId,
    window_id: tab?.windowId ?? null,
    title: tab?.title ?? '',
    url: tab?.url ?? '',
    active: tab?.active === true,
    status: tab?.status ?? 'unknown',
    navigation,
    ...(focused === undefined ? {} : { focused }),
  };
}

async function openTab(
  params: {
    url?: string;
    window_id?: number;
    active?: boolean;
    wait?: boolean;
    timeout_ms?: number;
  },
  signal?: AbortSignal,
): Promise<TabSuccessDetails> {
  const url = requireWebUrl(params.url);
  await assertSameOriginTabRoom(url);
  const windowId = await requireWindow(params.window_id);
  throwIfAborted(signal);

  const created = await browser.tabs.create({
    url,
    active: params.active === true,
    ...(windowId === undefined ? {} : { windowId }),
  });
  if (created.id === undefined) throw new Error('浏览器没有返回新标签页 id。');

  const result = await waitForLoad(
    created.id,
    params.timeout_ms ?? 10_000,
    params.wait ?? true,
    signal,
  );
  return toDetails('open', created.id, result.tab, result.navigation);
}

async function switchTab(
  toolCallId: string,
  params: { tab_id?: number; wait?: boolean; timeout_ms?: number },
  signal?: AbortSignal,
): Promise<TabSuccessDetails> {
  const target = await requireTab(params.tab_id, toolCallId);
  const tabId = requireTabId(target.id);
  throwIfAborted(signal);

  await runForTab(tabId, () => browser.tabs.update(tabId, { active: true }));
  invalidateInspectCache(tabId);

  let focused: boolean | undefined;
  if (!signal?.aborted) {
    try {
      await browser.windows.update(target.windowId, { focused: true });
      focused = true;
    } catch {
      focused = false;
    }
  }

  const result = await waitForLoad(
    tabId,
    params.timeout_ms ?? 10_000,
    params.wait ?? false,
    signal,
  );
  return toDetails('switch', tabId, result.tab, result.navigation, focused);
}

async function reloadTab(
  toolCallId: string,
  params: { tab_id?: number; wait?: boolean; timeout_ms?: number; bypass_cache?: boolean },
  signal?: AbortSignal,
): Promise<TabSuccessDetails> {
  const target = await requireTab(params.tab_id, toolCallId);
  const tabId = requireTabId(target.id);
  throwIfAborted(signal);

  let navigationStarted = false;
  const onUpdated = (updatedTabId: number, info: Browser.tabs.OnUpdatedInfo) => {
    if (updatedTabId !== tabId) return;
    if (info.status === 'loading' || info.status === 'complete' || typeof info.url === 'string') {
      navigationStarted = true;
    }
  };
  browser.tabs.onUpdated.addListener(onUpdated);
  try {
    await runForTab(tabId, () =>
      browser.tabs.reload(tabId, { bypassCache: params.bypass_cache === true }),
    );
  } finally {
    browser.tabs.onUpdated.removeListener(onUpdated);
  }
  invalidateInspectCache(tabId);

  const result = await waitForLoad(
    tabId,
    params.timeout_ms ?? 10_000,
    params.wait ?? true,
    signal,
    () => navigationStarted,
  );
  return toDetails('reload', tabId, result.tab, result.navigation);
}

export const tabTool: AgentTool<typeof parameters, TabDetails> = {
  name: 'tab',
  label: '管理标签页',
  description:
    '打开、切换或刷新网页标签页。open 默认在后台打开 http/https 地址（同一站点的标签页最多 2 个，已有的也算：超了会返回 too_many_tabs 并拒绝新开，先 list_tabs 复用已有标签页，或在当前页点击列表项读下一条）；switch 激活 list_tabs/read_page 返回的标签页并使其窗口获得焦点；reload 刷新指定标签页。地址和 tab_id 必须来自用户、当前页面或工具结果，不要猜。只负责换页面，不读正文、不找元素、不点击填写、不执行任意脚本、不关闭标签页。刷新可能丢失未保存内容，跨窗口切换会打断用户；只有任务明确需要时才调用。',
  parameters,
  replay: 'never',
  executionMode: 'sequential',
  async execute(toolCallId, params, signal) {
    try {
      throwIfAborted(signal);
      const details =
        params.action === 'open'
          ? await openTab(params, signal)
          : params.action === 'switch'
            ? await switchTab(toolCallId, params, signal)
            : await reloadTab(toolCallId, params, signal);
      return successResult(details);
    } catch (error) {
      if (error instanceof TabCancelled || signal?.aborted) {
        return errorResult('标签页操作已取消。');
      }
      if (error instanceof TabToolError) return errorResult(error.message, error.code);
      const message = errorMessage(error);
      return errorResult(
        `标签页操作失败：${message}。先检查页面状态；如果动作可能已经执行，不要重复操作。`,
      );
    }
  },
};
