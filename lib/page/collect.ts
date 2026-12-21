// biome-ignore-all lint/performance/useDomNodeTextContent: 采集/滚动需要用户实际看到的文字，textContent 会把隐藏模板也算进去
import type { PageTarget } from './target';

export interface CollectFieldSpec {
  selector?: string;
  attr?: string;
}

export interface CollectRequest extends PageTarget {
  fields?: Record<string, CollectFieldSpec>;
  limit?: number;
  dedupe?: boolean;
  viewportOnly?: boolean;
  maxNewItems?: number;
  scroll?: CollectScrollRequest;
  /** 后台需要保存后续批次时，限制一次注入带回的总字符数。 */
  snapshotBudget?: number;
  /** 内部：用户点停止时让页面内的滚动循环在下一轮退出。 */
  abortToken?: string;
}

export type CollectErrorCode =
  | 'selector_invalid'
  | 'not_found'
  | 'too_broad'
  | 'empty_text'
  | 'budget_exhausted'
  | 'ref_stale'
  | 'no_scroll';

type RefStoreLike = {
  byRef: Map<string, WeakRef<Element>>;
};

export interface CollectItem {
  [key: string]: string | null;
}

export interface CollectScrollSummary {
  rounds: number;
  at_bottom: boolean;
  end_marker: string | null;
  height: number;
  stopped_by: 'end' | 'stable' | 'budget' | 'rounds' | 'next' | 'items';
  moved?: boolean;
  new_items?: number;
}

export interface CollectSuccess {
  ok: true;
  title: string;
  url: string;
  selector: string;
  count: number;
  unique: number;
  returned: number;
  truncated: boolean;
  scan_truncated: boolean;
  viewportOnly?: boolean;
  duration_ms: number;
  items: CollectItem[];
  /** 仅交给后台持久化，不直接进入模型或聊天记录。 */
  remainingItems?: CollectItem[];
  scroll?: CollectScrollSummary;
}

export interface CollectFailure {
  ok: false;
  code: CollectErrorCode;
  message: string;
  title: string;
  url: string;
  count: number | null;
}

export type CollectOutcome = CollectSuccess | CollectFailure;

export interface CollectScrollRequest {
  container?: string;
  container_ref?: string;
  to?: 'next' | 'bottom';
  maxRounds?: number;
  /** 仅测试使用。 */
  settleMs?: number;
}

/**
 * 整个函数会被序列化注入页面，采样与滚动必须共享同一次注入的状态。
 * 默认只读当前列表，传 scroll 时从当前视口向下逐屏取样。
 */
export async function collectInPage(request: CollectRequest): Promise<CollectOutcome> {
  const MAX_MATCHES = 2000;
  const DEFAULT_LIMIT = 20;
  const MAX_LIMIT = 50;
  const FIELD_MAX = 300;
  const TIME_BUDGET_MS = 2000;
  const BLOCKED_ATTR = /^(value|srcdoc)$/i;
  const EVENT_ATTR = /^on/i;

  const started = performance.now();
  const title = document.title;
  const url = location.href;
  const abortToken = request.abortToken ?? '';
  const cancelled = () =>
    abortToken !== '' &&
    (globalThis as unknown as Record<string, unknown>).__pagehandCollectAbortToken === abortToken;

  const fail = (
    code: CollectErrorCode,
    message: string,
    count: number | null = null,
  ): CollectFailure => ({ ok: false, code, message, title, url, count });

  const normalize = (value: string): string => value.replace(/\s+/g, ' ').trim();
  const cut = (value: string, max: number): string =>
    value.length > max ? `${value.slice(0, max - 1)}…` : value;

  const textOf = (element: Element): string => {
    const node = element as HTMLElement;
    const raw = node.innerText || element.textContent || '';
    return normalize(raw);
  };

  const absoluteUrl = (raw: string): string | null => {
    if (!raw.trim()) return null;
    try {
      const parsed = new URL(raw, location.href);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
    } catch {
      return null;
    }
  };

  const REF_STORE_KEY = '__pagehandRefStoreV1';
  const selector = typeof request.selector === 'string' ? request.selector.trim() : '';
  const refId = typeof request.ref === 'string' ? request.ref.trim() : '';
  if (!selector && !refId) return fail('selector_invalid', '需要 selector 或 ref。');

  let refElement: Element | null = null;
  if (refId) {
    const holder = globalThis as unknown as Record<string, unknown>;
    const store = holder[REF_STORE_KEY] as RefStoreLike | undefined;
    refElement = store?.byRef.get(refId)?.deref() ?? null;
    if (!refElement?.isConnected) {
      return fail('ref_stale', `元素 ${refId} 已失效，请重新 inspect 获取新的 ref。`);
    }
  }

  const signatureOf = (el: Element): string => {
    const classes = Array.from(el.classList).sort().join('.');
    const role = el.getAttribute('role') ?? '';
    const testId = el.getAttribute('data-e2e') ?? el.getAttribute('data-testid') ?? '';
    return `${el.tagName.toLowerCase()}|${classes}|${role}|${testId}`;
  };

  /**
   * 从 ref 样本向上找同组项：先试样本本身的兄弟，再向上最多 3 层。
   * 优先 data-e2e/data-testid/role，其次完整签名，最后才用单个 class。
   */
  const groupFor = (sample: Element): Element[] => {
    let current = sample;
    for (let depth = 0; depth < 3; depth += 1) {
      const parent = current.parentElement;
      if (!parent) break;
      const siblings = Array.from(parent.children).filter((el) => el.tagName === current.tagName);
      if (siblings.length < 2) {
        current = parent;
        continue;
      }

      const keys: ((el: Element) => boolean)[] = [];
      const e2e = current.getAttribute('data-e2e');
      if (e2e) keys.push((el) => el.getAttribute('data-e2e') === e2e);
      const testId = current.getAttribute('data-testid');
      if (testId) keys.push((el) => el.getAttribute('data-testid') === testId);
      const role = current.getAttribute('role');
      if (role) keys.push((el) => el.getAttribute('role') === role);
      const signature = signatureOf(current);
      keys.push((el) => signatureOf(el) === signature);
      for (const cls of Array.from(current.classList)) {
        keys.push((el) => el.classList.contains(cls));
      }

      for (const matches of keys) {
        const group = siblings.filter((el) => el === current || matches(el));
        if (group.length >= 2) return group;
      }

      current = parent;
    }
    return [sample];
  };

  const rawLimit =
    typeof request.limit === 'number' && Number.isFinite(request.limit)
      ? Math.floor(request.limit)
      : DEFAULT_LIMIT;
  const limit = Math.min(MAX_LIMIT, Math.max(1, rawLimit));
  const dedupe = request.dedupe !== false;
  const fieldEntries = request.fields ? Object.entries(request.fields) : [];
  const useFields = fieldEntries.length > 0;

  for (const [name, spec] of fieldEntries) {
    if (!spec?.selector) continue;
    try {
      document.querySelector(spec.selector);
    } catch {
      return fail('selector_invalid', `字段「${name}」的选择器「${spec.selector}」语法无效。`);
    }
  }

  const readItem = (node: Element): CollectItem => {
    const item: CollectItem = {};

    if (useFields) {
      for (const [name, spec] of fieldEntries) {
        if (!spec) {
          item[name] = null;
          continue;
        }
        let target: Element | null = node;
        if (spec.selector) {
          try {
            target = node.querySelector(spec.selector);
          } catch {
            target = null;
          }
        }
        if (!target) {
          item[name] = null;
          continue;
        }

        if (spec.attr) {
          const attr = spec.attr.trim();
          if (!attr || BLOCKED_ATTR.test(attr) || EVENT_ATTR.test(attr)) {
            item[name] = null;
            continue;
          }
          const raw = target.getAttribute(attr);
          if (raw === null) {
            item[name] = null;
            continue;
          }
          item[name] =
            attr.toLowerCase() === 'href' || attr.toLowerCase() === 'src'
              ? absoluteUrl(raw)
              : /^\s*javascript:/i.test(raw)
                ? null
                : cut(raw, FIELD_MAX);
        } else {
          item[name] = cut(textOf(target), FIELD_MAX) || null;
        }
      }
    } else {
      const text = cut(textOf(node), FIELD_MAX);
      const anchor = node.matches('a[href]') ? node : node.querySelector('a[href]');
      const href = anchor ? absoluteUrl(anchor.getAttribute('href') ?? '') : null;
      item.text = text || null;
      item.href = href;
    }
    return item;
  };

  const listLabel = refElement
    ? selector
      ? `ref:${refId} → ${selector}`
      : `ref:${refId}（同组兄弟）`
    : selector;
  // 一行可能在多个视口中出现，同一个节点也可能被复用为别的行。
  // 同一标识保留最近一次非空值。没有标识时按内容和同屏次序辨认重叠的行。
  const observed = new Map<string, CollectItem>();
  const readable = (item: CollectItem) =>
    Object.values(item).some((value) => value !== null && value !== '');
  let count = 0;
  let scanMs = 0;
  let scanTruncated = false;

  const nextScreen = request.scroll?.to === 'next';
  const viewportOnly = nextScreen || request.viewportOnly === true;
  // 以裁剪后的可见矩形做采样。固定导航可能遮住中心，边缘仍有可见部分。
  function visibleBox(node: Element) {
    const rect = node.getBoundingClientRect();
    let left = Math.max(0, rect.left);
    let right = Math.min(window.innerWidth, rect.right);
    let top = Math.max(0, rect.top);
    let bottom = Math.min(window.innerHeight, rect.bottom);
    if (left >= right || top >= bottom) return false;
    for (let el: Element | null = node; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        style.opacity === '0'
      )
        return false;
      if (el === node || el === document.documentElement) continue;
      const clipX = /auto|scroll|hidden|clip|overlay/.test(style.overflowX || style.overflow);
      const clipY = /auto|scroll|hidden|clip|overlay/.test(style.overflowY || style.overflow);
      if (!clipX && !clipY) continue;
      const box = el.getBoundingClientRect();
      if (clipX) {
        left = Math.max(left, box.left + el.clientLeft);
        right = Math.min(right, box.left + el.clientLeft + (el.clientWidth || box.width));
      }
      if (clipY) {
        top = Math.max(top, box.top + el.clientTop);
        bottom = Math.min(bottom, box.top + el.clientTop + (el.clientHeight || box.height));
      }
      if (left >= right || top >= bottom) return false;
    }
    return { left, right, top, bottom };
  }

  function inViewport(node: Element) {
    const box = visibleBox(node);
    if (!box) return false;
    const { left, right, top, bottom } = box;
    if (typeof document.elementFromPoint !== 'function') return true;
    return [
      [0.5, 0.5],
      [0.1, 0.1],
      [0.9, 0.9],
      [0.1, 0.9],
      [0.9, 0.1],
    ].some(([x = 0.5, y = 0.5]) => {
      const hit = document.elementFromPoint(left + (right - left) * x, top + (bottom - top) * y);
      return !hit || node.contains(hit) || hit.contains(node);
    });
  }

  // 内层滚动区可能只露出半屏。扣除固定栏占用的高度，避免跳过中间的行。
  function visibleHeight(scope?: Element) {
    const box = scope
      ? visibleBox(scope)
      : { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
    if (!box) return 0;
    let { top, bottom } = box;
    if (typeof document.elementFromPoint === 'function') {
      for (const fraction of [0.25, 0.5, 0.75]) {
        const x = box.left + (box.right - box.left) * fraction;
        for (const y of [top + 0.5, bottom - 0.5]) {
          for (
            let el = document.elementFromPoint(x, y);
            el && el !== scope;
            el = el.parentElement
          ) {
            const position = getComputedStyle(el).position;
            if (position !== 'fixed' && position !== 'sticky') continue;
            const bar = el.getBoundingClientRect();
            // 全高的侧栏不占用旁边列表的纵向空间。
            if (bar.height >= box.bottom - box.top && bar.width < box.right - box.left) break;
            if (bar.top <= top + 1) top = Math.max(top, bar.bottom);
            else if (bar.bottom >= bottom - 1) bottom = Math.min(bottom, bar.top);
            break;
          }
        }
      }
    }
    return bottom - top;
  }

  const scan = (container?: Element): CollectFailure | null => {
    const start = performance.now();
    if (refElement && !refElement.isConnected) {
      return fail('ref_stale', `元素 ${refId} 已失效，请改用 selector 采集滚动列表。`);
    }
    let nodes: NodeListOf<Element> | Element[];
    try {
      nodes =
        refElement && !selector
          ? groupFor(refElement)
          : (refElement ?? document).querySelectorAll(selector);
    } catch {
      return fail('selector_invalid', `选择器「${selector}」语法无效。`);
    }
    if (nodes.length > MAX_MATCHES) {
      if (observed.size > 0) {
        scanTruncated = true;
        return null;
      }
      return fail('too_broad', `匹配到 ${nodes.length} 个元素，范围太宽。`, nodes.length);
    }
    if (!request.scroll) count = 0;
    const occurrences = new Map<string, number>();
    for (const node of nodes) {
      if (performance.now() - start + scanMs >= TIME_BUDGET_MS) {
        scanTruncated = true;
        break;
      }
      if (container && !container.contains(node)) continue;
      if (viewportOnly && !inViewport(node)) continue;
      const item = readItem(node);
      if (!request.scroll) {
        count++;
        observed.set(String(observed.size), item);
        continue;
      }
      const id =
        node.getAttribute('data-id') ||
        node.getAttribute('aria-rowindex') ||
        node.getAttribute('aria-posinset');
      const row = id ? `id:${id}` : JSON.stringify(item);
      const occurrence = (occurrences.get(row) ?? 0) + 1;
      occurrences.set(row, occurrence);
      const key = `${occurrence}:${row}`;
      if (observed.has(key)) {
        if (readable(item)) observed.set(key, item);
        continue;
      }
      if (observed.size >= MAX_MATCHES) {
        scanTruncated = true;
        break;
      }
      observed.set(key, item);
      count = observed.size;
    }
    scanMs += performance.now() - start;
    return null;
  };

  const collectWhileScrolling = async (
    scroll: CollectScrollRequest,
  ): Promise<CollectScrollSummary | CollectFailure> => {
    const MAX_ROUNDS = 40;
    const MAX_MS = 25_000;
    const DEFAULT_SETTLE_MS = 600;

    let container: Element | null = null;
    if (scroll.container_ref) {
      const holder = globalThis as unknown as Record<string, unknown>;
      const store = holder[REF_STORE_KEY] as RefStoreLike | undefined;
      container = store?.byRef.get(scroll.container_ref)?.deref() ?? null;
      if (!container?.isConnected) {
        return fail(
          'ref_stale',
          `元素 ${scroll.container_ref} 已失效，请重新 inspect 获取新的 ref。`,
        );
      }
    } else if (scroll.container) {
      try {
        container = document.querySelector(scroll.container);
      } catch {
        return fail('selector_invalid', `选择器「${scroll.container}」语法无效。`);
      }
      if (!container) return fail('not_found', `页面里没有匹配「${scroll.container}」的滚动容器。`);
    } else {
      container = document.scrollingElement ?? document.documentElement;
    }

    const page = container === document.scrollingElement || container === document.documentElement;
    const scope = page ? undefined : container;
    const firstFailure = scan(scope);
    if (firstFailure) return firstFailure;
    const initialKeys = new Set(observed.keys());
    const reachedTarget = () => {
      if (!request.maxNewItems || observed.size < request.maxNewItems) return false;
      const values = [...observed.values()].filter(readable);
      return (
        (dedupe ? new Set(values.map((v) => JSON.stringify(v))).size : values.length) >=
        request.maxNewItems
      );
    };
    const metrics = () => {
      const element = container as HTMLElement;
      return page
        ? {
            top: window.scrollY,
            height: (document.scrollingElement ?? document.documentElement).scrollHeight,
            client: window.innerHeight,
          }
        : { top: element.scrollTop, height: element.scrollHeight, client: element.clientHeight };
    };
    const initial = metrics();
    if (!nextScreen && !scanTruncated && reachedTarget()) {
      return {
        rounds: 0,
        at_bottom: initial.top + initial.client >= initial.height - 2,
        end_marker: null,
        height: initial.height,
        stopped_by: 'items',
        moved: false,
        new_items: 0,
      };
    }
    if (initial.height <= initial.client + 2) {
      return fail(
        'no_scroll',
        '这个容器没有可纵向滚动的区域；换一个内层列表 selector，或先 inspect 找滚动容器。',
      );
    }

    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const visibleText = (el: Element | null): string =>
      (el as HTMLElement | null)?.innerText ?? el?.textContent ?? '';
    const maxRounds = nextScreen
      ? 1
      : Math.min(MAX_ROUNDS, Math.max(1, Math.floor(scroll.maxRounds ?? MAX_ROUNDS)));
    const settleMs = Math.max(0, Math.floor(scroll.settleMs ?? DEFAULT_SETTLE_MS));
    let rounds = 0;
    let stable = 0;
    let endMarker: string | null = null;
    let stoppedBy: CollectScrollSummary['stopped_by'] = 'rounds';

    while (!scanTruncated && rounds < maxRounds && performance.now() - started < MAX_MS) {
      if (cancelled()) break;
      const before = metrics();
      const remaining = Math.max(0, before.height - before.client - before.top);
      const height = viewportOnly ? Math.min(before.client, visibleHeight(scope)) : before.client;
      if (height <= 0) return fail('no_scroll', '滚动容器不可见，请先核对遮挡和容器位置。');
      const step =
        !viewportOnly && remaining <= height
          ? remaining
          : Math.min(remaining, Math.max(1, Math.floor(height * 0.85)));
      const target = before.top + step;
      if (page) window.scrollTo(window.scrollX, target);
      else (container as HTMLElement).scrollTop = target;
      await sleep(settleMs);
      if (cancelled()) break;
      if (!container.isConnected)
        return fail('ref_stale', '滚动容器已被页面替换，请重新 inspect 获取当前容器。');
      const previousCount = count;
      if (location.href !== url) return fail('ref_stale', '采集期间页面已跳转，先核对当前页。');
      if (nextScreen) {
        // 下一屏只返回滚动后的可见卡片，保留重叠区以便补读跨屏内容。
        observed.clear();
        count = 0;
      }
      const failure = scan(scope);
      if (failure) return failure;
      rounds++;
      if (scanTruncated) break;
      const after = metrics();
      const distance = Math.max(0, after.height - after.client - after.top);
      // 很多列表在首屏就挂好页脚，尚在中途时不能只凭页脚文字宣布到底。
      if (
        distance <= 2 ||
        (remaining <= before.client && after.top < target && after.height <= before.height)
      ) {
        const text = page ? visibleText(document.body) : visibleText(container);
        const tail = text.slice(-300);
        const match = tail.match(
          /(暂时没有更多评论|没有更多评论|没有更多了|已经到底|到底了|no more)/i,
        );
        if (match) {
          endMarker = match[0];
          stoppedBy = 'end';
          break;
        }
      }
      if (nextScreen || reachedTarget()) {
        stoppedBy = nextScreen ? 'next' : 'items';
        break;
      }
      if (distance <= 2 && after.height <= before.height + 1 && count === previousCount) {
        stable += 1;
        if (stable >= 2) {
          stoppedBy = 'stable';
          break;
        }
      } else {
        stable = 0;
      }
    }
    if (stoppedBy === 'rounds' && (scanTruncated || performance.now() - started >= MAX_MS))
      stoppedBy = 'budget';
    if (stoppedBy === 'budget' || stoppedBy === 'rounds') scanTruncated = true;
    const final = metrics();
    // 结束标记比「离底 2px」更可信：列表末尾常有 footer、占位或高度取整误差。
    const atBottom =
      Math.max(0, final.height - final.client - final.top) <= 2 ||
      endMarker !== null ||
      stoppedBy === 'end';
    return {
      rounds,
      at_bottom: atBottom,
      moved: Math.abs(final.top - initial.top) > 1,
      new_items: [...observed.keys()].filter((key) => !initialKeys.has(key)).length,
      end_marker: endMarker,
      height: final.height,
      stopped_by: stoppedBy,
    };
  };

  const failure = request.scroll ? null : scan();
  if (failure) return failure;
  const scroll = request.scroll ? await collectWhileScrolling(request.scroll) : undefined;
  if (scroll && 'ok' in scroll) return scroll;
  const items: CollectItem[] = [];
  const remainingItems: CollectItem[] = [];
  let budget = request.snapshotBudget ?? 0;
  const seen = new Set<string>();
  let unique = 0;
  for (const item of observed.values()) {
    if (!readable(item)) continue;
    const key = dedupe || budget > 0 ? JSON.stringify(item) : '';
    if (dedupe) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    unique++;
    if (budget > 0) {
      budget -= key.length + 1;
      if (budget <= 0) remainingItems.length = 0;
    }
    if (items.length < limit) items.push(item);
    else if (budget > 0) remainingItems.push(item);
  }
  if (unique === 0 && !(viewportOnly && !count && !scanTruncated)) {
    if (scanTruncated) {
      return fail(
        'budget_exhausted',
        `扫描尚未完成，已匹配到 ${count} 个元素，但还没有取到可用内容。`,
        count,
      );
    }
    if (!count) return fail('not_found', `没有匹配「${listLabel}」的元素。`);
    return fail(
      'empty_text',
      `匹配到 ${count} 个元素，但没有取到可用文本；内容可能在图片、iframe 或 shadow DOM 里。`,
      count,
    );
  }
  return {
    ok: true,
    title,
    url,
    selector: listLabel,
    count,
    unique,
    ...(scroll ? { scroll } : {}),
    ...(viewportOnly ? { viewportOnly: true } : {}),
    returned: items.length,
    truncated: unique > items.length || scanTruncated,
    scan_truncated: scanTruncated,
    duration_ms: Math.round(performance.now() - started),
    items,
    ...(remainingItems.length ? { remainingItems } : {}),
  };
}

/** 用户点停止时由后台注入，让同一页面里正在滚动的 collect 循环在下一轮退出。 */
export function cancelCollectScrollInPage(token: string): void {
  (globalThis as unknown as Record<string, unknown>).__pagehandCollectAbortToken = token;
}
