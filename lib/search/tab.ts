/**
 * 搜索标签页的生命周期：复用同一个后台标签页、等导航完成、注入抽取函数、失败时收尾。
 *
 * 为什么用后台标签页而不是纯 fetch：搜索引擎的结果页依赖脚本渲染，直接 fetch 拿到的
 * 往往是没有结果的骨架；标签页用的是用户自己的浏览器环境，不需要额外密钥，也不会
 * 因为缺少 Cookie 被当成机器人。代价是标签栏里会多一个不抢焦点的标签页，所以这里
 * 全模块只保留一个，后续搜索复用同一个。
 */

import { type Browser, browser } from 'wxt/browser';
import { normalizeHits } from './results';
import type { RawSearchPage, SearchEngine, SearchErrorCode, SearchOutcome } from './types';

const NAVIGATION_TIMEOUT_MS = 12_000;
const EXTRACT_TIMEOUT_MS = 5_000;

/** 当前复用的搜索标签页；只在本模块内维护，不用 storage，重启浏览器自然失效。 */
let searchTabId: number | null = null;
/** 多个会话可能同时搜索，串行化避免抢用同一个标签页。 */
let queue: Promise<unknown> = Promise.resolve();

type LoadState = 'complete' | 'timeout' | 'closed' | 'aborted';

const injectScript = browser.scripting.executeScript as unknown as (details: {
  target: { tabId: number };
  func: () => unknown;
}) => Promise<{ result?: unknown }[]>;

export function serializeSearch<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function getTab(tabId: number): Promise<Browser.tabs.Tab | null> {
  try {
    return await browser.tabs.get(tabId);
  } catch {
    return null;
  }
}

function isEnginePage(hostSuffix: string, url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return host === hostSuffix || host.endsWith(`.${hostSuffix}`);
  } catch {
    return false;
  }
}

/** 人机验证页不一定在引擎域名下（百度会跳到 wappass），按地址特征单独判断。 */
function looksBlocked(url: string | undefined): boolean {
  return typeof url === 'string' && /wappass|verify|captcha|challenge/i.test(url);
}

/** 本模块导航过的引擎域名集合：判断某张标签页是不是「我们自己的搜索页」，决定能否复用/关闭。 */
const ownedHosts = new Set<string>();

/** 是不是我们自己的搜索页：曾经用过的任一引擎域名都算，换引擎时可直接复用同一个标签页。 */
function isOwnedEnginePage(url: string | undefined): boolean {
  if (!url) return false;
  for (const host of ownedHosts) {
    if (isEnginePage(host, url)) return true;
  }
  return false;
}

/**
 * 等标签页加载完成。
 *
 * `navigate` 非空时先挂监听再发导航：复用旧标签页时它可能还停在上一页的 `complete`
 * 状态，先读状态会把「旧页面加载完了」当成「新搜索完成了」。
 */
function loadTab(
  tabId: number,
  navigate: (() => Promise<unknown>) | null,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<LoadState> {
  return new Promise<LoadState>((resolve) => {
    let settled = false;

    const finish = (state: LoadState) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(onUpdated);
      browser.tabs.onRemoved.removeListener(onRemoved);
      signal?.removeEventListener('abort', onAbort);
      resolve(state);
    };

    const timer = setTimeout(() => finish('timeout'), timeoutMs);
    const onUpdated = (id: number, info: Browser.tabs.OnUpdatedInfo) => {
      if (id === tabId && info.status === 'complete') finish('complete');
    };
    const onRemoved = (id: number) => {
      if (id === tabId) finish('closed');
    };
    const onAbort = () => finish('aborted');

    browser.tabs.onUpdated.addListener(onUpdated);
    browser.tabs.onRemoved.addListener(onRemoved);
    signal?.addEventListener('abort', onAbort, { once: true });

    if (navigate) {
      void navigate().catch(() => finish('closed'));
      return;
    }
    // 新建的标签页可能已经加载完：挂完监听再补读一次当前状态。
    void browser.tabs
      .get(tabId)
      .then((tab) => {
        if (tab.status === 'complete') finish('complete');
      })
      .catch(() => finish('closed'));
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('页面没有在预期时间内返回结果')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function extractPage(engine: SearchEngine, tabId: number): Promise<RawSearchPage> {
  const results = await injectScript({
    target: { tabId },
    func: engine.extract as unknown as () => unknown,
  });
  const page = results[0]?.result as RawSearchPage | undefined;
  if (!page || !Array.isArray(page.hits)) {
    throw new Error('页面里没有找到可解析的结果列表');
  }
  return page;
}

/**
 * 失败收尾：只关「还是我们那张搜索页」的标签页。
 * 用户自己把它导航到别处时只放弃引用，不关用户的页面。
 */
async function discard(tabId: number): Promise<void> {
  if (searchTabId !== tabId) return;
  searchTabId = null;
  const tab = await getTab(tabId);
  if (!tab) return;
  if (!isOwnedEnginePage(tab.url) && !looksBlocked(tab.url)) return;
  try {
    await browser.tabs.remove(tabId);
  } catch {
    // 标签页已经被用户关掉了，这里不是错误。
  }
}

export interface SearchRunOptions {
  limit: number;
  /** 搜索完成后是否关掉标签页；设置为关闭时下次搜索会重新开一个。 */
  closeAfter: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** 在后台标签页里跑一次搜索。调用方负责串行化（见 serializeSearch）。 */
export async function searchInTab(
  engine: SearchEngine,
  query: string,
  options: SearchRunOptions,
): Promise<SearchOutcome> {
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? NAVIGATION_TIMEOUT_MS;

  const fail = (code: SearchErrorCode, error: string): SearchOutcome => ({
    engine,
    status: 'failed',
    hits: [],
    tabId: searchTabId,
    durationMs: Date.now() - startedAt,
    code,
    error,
  });

  const url = engine.buildUrl(query);
  if (!url) {
    return fail('invalid_query', `${engine.name} 的结果页地址模板无效，无法生成搜索链接。`);
  }
  ownedHosts.add(engine.hostSuffix);
  const existing = searchTabId === null ? null : await getTab(searchTabId);
  const reuse = existing !== null && existing.id !== undefined && isOwnedEnginePage(existing.url);

  let tabId: number;
  if (reuse && existing?.id !== undefined) {
    tabId = existing.id;
  } else {
    const created = await browser.tabs.create({ url, active: false }).catch(() => null);
    if (!created || created.id === undefined) {
      return fail('tab_create_failed', '浏览器没能创建搜索标签页，可能所有窗口都已关闭。');
    }
    tabId = created.id;
    searchTabId = tabId;
  }

  const state = reuse
    ? await loadTab(
        tabId,
        () => browser.tabs.update(tabId, { url, active: false }),
        timeoutMs,
        options.signal,
      )
    : await loadTab(tabId, null, timeoutMs, options.signal);

  if (state === 'aborted') {
    await discard(tabId);
    return fail('navigation_timeout', '搜索已取消。');
  }
  if (state === 'closed') {
    searchTabId = null;
    return fail('tab_closed', '搜索标签页被关闭，没有拿到结果。');
  }
  if (state === 'timeout') {
    await discard(tabId);
    return fail(
      'navigation_timeout',
      `结果页在 ${Math.round(timeoutMs / 1000)} 秒内没有加载完，可能是网络慢或被拦截。`,
    );
  }

  const tab = await getTab(tabId);
  if (!tab) {
    searchTabId = null;
    return fail('tab_closed', '搜索标签页已不存在，没有拿到结果。');
  }
  // 内置引擎要求停在引擎域名；自定义引擎可能重定向或在内网，跳过这层校验直接尝试抽取。
  if (engine.verifyHost && !isEnginePage(engine.hostSuffix, tab.url)) {
    await discard(tabId);
    if (looksBlocked(tab.url)) {
      return {
        engine,
        status: 'blocked',
        hits: [],
        tabId: null,
        durationMs: Date.now() - startedAt,
        code: 'wrong_page',
        error: `${engine.name} 要求先通过人机验证，没有返回搜索结果。`,
      };
    }
    return fail('wrong_page', `结果页跳到了 ${tab.url ?? '未知地址'}，不是可解析的搜索页。`);
  }

  let page: RawSearchPage;
  try {
    page = await withTimeout(extractPage(engine, tabId), EXTRACT_TIMEOUT_MS);
  } catch (error) {
    await discard(tabId);
    const message = error instanceof Error ? error.message : String(error);
    return fail('extract_failed', `读取搜索结果失败：${message}。`);
  }

  const hits = normalizeHits(page.hits, options.limit);
  const status = hits.length > 0 ? 'ok' : page.blocked ? 'blocked' : 'empty';

  if (options.closeAfter) {
    if (searchTabId === tabId) searchTabId = null;
    try {
      await browser.tabs.remove(tabId);
    } catch {
      // 用户先关掉了，同样算完成。
    }
  }

  return {
    engine,
    status,
    hits,
    tabId: options.closeAfter ? null : tabId,
    durationMs: Date.now() - startedAt,
  };
}
