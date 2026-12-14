/**
 * 搜索标签页池：最多保留 3 个后台标签页，并行搜索时各用各的，串行搜索时轮换使用最久没用的那个。
 *
 * 为什么用后台标签页而不是纯 fetch：搜索引擎的结果页依赖脚本渲染，直接 fetch 拿到的
 * 往往是没有结果的骨架；标签页用的是用户自己的浏览器环境，不需要额外密钥，也不会
 * 因为缺少 Cookie 被当成机器人。
 *
 * 为什么是「少量池」而不是「全串行一个」或「每次新开」：
 * - 一次只用一个标签页时，连续查十几个词就是同一个标签页疯狂导航（观感像失控刷新，也更容易被降级）；
 * - 每次新开一个又会在标签栏堆一堆结果页；
 * - 最多 3 个后台标签页，既能并行跑一批查询，又不会弄乱浏览器；串行请求按「最久没用」轮换。
 * 标签页在被复用前会校验仍在引擎域名下（用户自己导航走了就放弃引用、不关用户的页面）。
 */

import { type Browser, browser } from 'wxt/browser';
import { sameSearchQuery } from './relevance';
import { normalizeHits } from './results';
import type { RawSearchPage, SearchEngine, SearchErrorCode, SearchOutcome } from './types';

const NAVIGATION_TIMEOUT_MS = 12_000;
const EXTRACT_TIMEOUT_MS = 5_000;
/** 等页面真正刷新成「这次查询」的结果：搜索框回显对不上就继续等。 */
const READY_TIMEOUT_MS = 4_000;
const READY_POLL_MS = 250;
/** 结果已经出现后再等一小会，避免读到列表还在渲染的中间状态。 */
const SETTLE_MS = 350;
/** 同一个标签页两次搜索之间最少间隔：连续快速导航既像刷量，也容易被搜索引擎降级。 */
const MIN_SEARCH_INTERVAL_MS = 1_200;
/** 搜索标签页池大小：并行搜索最多同时用这么多个后台标签页。 */
export const SEARCH_POOL_SIZE = 3;

interface PooledTab {
  id: number;
  busy: boolean;
  /** 上一次在这张标签页上跑完搜索的时间；空闲时按它从旧到新挑，轮换使用。 */
  lastFinishedAt: number;
}

/** 只在本模块内维护，不用 storage；重启浏览器自然失效。 */
let pool: PooledTab[] = [];
/** 正在执行的搜索数（信号量）：不超过池大小，多余的排队。 */
let activeSlots = 0;
const slotWaiters: (() => void)[] = [];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function acquireSlot(): Promise<void> {
  if (activeSlots < SEARCH_POOL_SIZE) {
    activeSlots += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    slotWaiters.push(resolve);
  });
}

function releaseSlot(): void {
  const next = slotWaiters.shift();
  if (next) {
    // 名额直接移交给排队的搜索，不经过 0→1 的空档。
    next();
    return;
  }
  activeSlots = Math.max(0, activeSlots - 1);
}

function removePoolEntry(tabId: number): void {
  pool = pool.filter((item) => item.id !== tabId);
}

type LoadState = 'complete' | 'timeout' | 'closed' | 'aborted';

const injectScript = browser.scripting.executeScript as unknown as (details: {
  target: { tabId: number };
  func: () => unknown;
}) => Promise<{ result?: unknown }[]>;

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

/** 挑一张空闲且还停在引擎页上的标签页；最久没用的优先（轮换使用）。 */
async function leaseTab(): Promise<PooledTab | null> {
  while (true) {
    const idle = pool
      .filter((item) => !item.busy)
      .sort((left, right) => left.lastFinishedAt - right.lastFinishedAt)[0];
    if (!idle) return null;
    // 先占住再校验：await 期间别的搜索不会又挑到同一张。
    idle.busy = true;
    const tab = await getTab(idle.id);
    if (tab && isOwnedEnginePage(tab.url)) return idle;
    // 被用户关了，或用户把它导航去了别的站：放弃引用，不关用户的页面。
    removePoolEntry(idle.id);
  }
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
 * 失败收尾：把标签页从池里移除，并只关「还是我们那张搜索页」的标签页。
 * 用户自己把它导航到别处时只放弃引用，不关用户的页面。
 */
async function discard(tabId: number): Promise<void> {
  if (!pool.some((item) => item.id === tabId)) return;
  removePoolEntry(tabId);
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
  /** 搜索完成后是否关掉标签页；为 true 时每次搜索现开现关，不留在池里。 */
  closeAfter: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

type ReadyExtract =
  | { ok: true; page: RawSearchPage; stale: boolean }
  | { ok: false; error: string };

/**
 * 从页面里取结果，并确认它真的是「这次查询」的结果：
 * 1. 搜索框回显（page.query）与本次 query 不一致 → 页面还没刷新完，隔一会再读；
 * 2. 结果已经有条目后，再停一小会重新读一次，确认列表稳定且查询没变才交出去；
 * 3. 超时仍对不上 → 标记 stale，调用方丢弃并换引擎，绝不把上一次查询的结果返回给模型。
 * 自定义引擎拿不到回显（page.query 为空）时，只做「有结果 + 稳定」的等待。
 */
async function waitForSearchPage(
  engine: SearchEngine,
  tabId: number,
  query: string,
  extractTimeoutMs: number,
): Promise<ReadyExtract> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let last: RawSearchPage | null = null;
  let sawMismatch = false;
  let readError: string | null = null;

  while (true) {
    try {
      last = await withTimeout(extractPage(engine, tabId), extractTimeoutMs);
      readError = null;
    } catch (error) {
      readError = error instanceof Error ? error.message : String(error);
      if (Date.now() >= deadline) return { ok: false, error: readError };
      await sleep(READY_POLL_MS);
      continue;
    }

    if (last.blocked) return { ok: true, page: last, stale: false };
    const echo = typeof last.query === 'string' ? last.query.trim() : '';
    const echoKnown = echo.length > 0;
    if (echoKnown && !sameSearchQuery(echo, query)) {
      sawMismatch = true;
      if (Date.now() >= deadline) return { ok: true, page: last, stale: true };
      await sleep(READY_POLL_MS);
      continue;
    }

    if (last.hits.length > 0) {
      await sleep(SETTLE_MS);
      try {
        const settled = await withTimeout(extractPage(engine, tabId), extractTimeoutMs);
        const settledEcho = typeof settled.query === 'string' ? settled.query.trim() : '';
        if (settledEcho.length > 0 && !sameSearchQuery(settledEcho, query)) {
          sawMismatch = true;
          last = settled;
          if (Date.now() >= deadline) return { ok: true, page: last, stale: true };
          continue;
        }
        if (!settled.blocked && settled.hits.length > 0) {
          return { ok: true, page: settled, stale: false };
        }
        return { ok: true, page: last, stale: false };
      } catch {
        // 稳定复读失败不影响已经有内容的那次抽取。
        return { ok: true, page: last, stale: false };
      }
    }

    if (Date.now() >= deadline) {
      return { ok: true, page: last, stale: sawMismatch };
    }
    await sleep(READY_POLL_MS);
  }
}

/**
 * 在后台标签页池里跑一次搜索。可以并发调用：最多 SEARCH_POOL_SIZE 个同时进行，
 * 每个用自己的标签页，超过的排队等空位；同一个标签页两次搜索之间至少隔 MIN_SEARCH_INTERVAL_MS。
 */
export async function searchInTab(
  engine: SearchEngine,
  query: string,
  options: SearchRunOptions,
): Promise<SearchOutcome> {
  await acquireSlot();
  const lease: { entry: PooledTab | null } = { entry: null };
  try {
    return await runSearch(engine, query, options, lease);
  } finally {
    const entry = lease.entry;
    if (entry) {
      entry.lastFinishedAt = Date.now();
      // 被 discard / closeAfter 移除的标签页不在池里，不用再标回空闲。
      if (pool.includes(entry)) entry.busy = false;
    }
    releaseSlot();
  }
}

async function runSearch(
  engine: SearchEngine,
  query: string,
  options: SearchRunOptions,
  lease: { entry: PooledTab | null },
): Promise<SearchOutcome> {
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? NAVIGATION_TIMEOUT_MS;
  const activeTabId = () => (lease.entry && pool.includes(lease.entry) ? lease.entry.id : null);

  const fail = (code: SearchErrorCode, error: string): SearchOutcome => ({
    engine,
    status: 'failed',
    hits: [],
    tabId: activeTabId(),
    durationMs: Date.now() - startedAt,
    code,
    error,
  });

  const url = engine.buildUrl(query);
  if (!url) {
    return fail('invalid_query', `${engine.name} 的结果页地址模板无效，无法生成搜索链接。`);
  }
  ownedHosts.add(engine.hostSuffix);

  let entry = await leaseTab();
  const reuse = entry !== null;
  let tabId: number;
  if (entry) {
    tabId = entry.id;
    // 同一个标签页两次搜索之间留出间隔：快速连续导航同一个结果页观感像失控刷新，也容易被降级。
    if (entry.lastFinishedAt > 0) {
      const wait = MIN_SEARCH_INTERVAL_MS - (Date.now() - entry.lastFinishedAt);
      if (wait > 0) await sleep(wait);
    }
  } else {
    const created = await browser.tabs.create({ url, active: false }).catch(() => null);
    if (!created || created.id === undefined) {
      return fail('tab_create_failed', '浏览器没能创建搜索标签页，可能所有窗口都已关闭。');
    }
    tabId = created.id;
    entry = { id: tabId, busy: true, lastFinishedAt: 0 };
    pool.push(entry);
  }
  lease.entry = entry;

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
    removePoolEntry(tabId);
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
    removePoolEntry(tabId);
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

  let extracted: ReadyExtract;
  try {
    extracted = await waitForSearchPage(engine, tabId, query, EXTRACT_TIMEOUT_MS);
  } catch (error) {
    await discard(tabId);
    const message = error instanceof Error ? error.message : String(error);
    return fail('extract_failed', `读取搜索结果失败：${message}。`);
  }
  if (!extracted.ok) {
    await discard(tabId);
    return fail('extract_failed', `读取搜索结果失败：${extracted.error}。`);
  }
  if (extracted.stale) {
    // 页面一直停在上一次查询：宁可失败换引擎，也不把错配的结果交出去。
    await discard(tabId);
    return fail(
      'stale_page',
      `${engine.name} 结果页一直没刷新到这次查询（页面还停在上一次搜索的结果），已丢弃、没有当作结果返回。`,
    );
  }
  const page = extracted.page;

  const hits = normalizeHits(page.hits, options.limit);
  const status = hits.length > 0 ? 'ok' : page.blocked ? 'blocked' : 'empty';

  if (options.closeAfter) {
    removePoolEntry(tabId);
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
