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
  stopped_by: 'end' | 'stable' | 'budget' | 'rounds';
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
  duration_ms: number;
  items: CollectItem[];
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
  /** 测试和内部调用用；工具不暴露这个参数。 */
  maxRounds?: number;
  settleMs?: number;
}

export interface CollectScrollFailure {
  ok: false;
  code: 'selector_invalid' | 'not_found' | 'ref_stale' | 'no_scroll';
  message: string;
}

export type CollectScrollResult = ({ ok: true } & CollectScrollSummary) | CollectScrollFailure;

/**
 * 注入到页面里执行。函数会被序列化，不能引用模块级变量。
 * 只读：不点击、不滚动、不提交、不写 DOM，也不读取输入框的 value。
 */
export function collectInPage(request: CollectRequest): CollectOutcome {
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

  let nodes: Element[];
  let listLabel = selector;
  if (refElement && selector) {
    let matches: Element[];
    try {
      matches = Array.from(refElement.querySelectorAll(selector));
    } catch {
      return fail('selector_invalid', `选择器「${selector}」语法无效。`);
    }
    if (matches.length === 0) {
      return fail('not_found', `ref「${refId}」指向的容器里没有匹配「${selector}」的元素。`);
    }
    nodes = matches;
    listLabel = `ref:${refId} → ${selector}`;
  } else if (refElement) {
    nodes = groupFor(refElement);
    listLabel = `ref:${refId}（同组兄弟）`;
  } else {
    let matches: NodeListOf<Element>;
    try {
      matches = document.querySelectorAll(selector);
    } catch {
      return fail('selector_invalid', `选择器「${selector}」语法无效。`);
    }
    nodes = Array.from(matches);
  }

  if (nodes.length === 0) {
    return fail(
      'not_found',
      refElement
        ? `ref「${refId}」没有找到可采集的同组元素。`
        : `页面里没有匹配「${selector}」的元素。`,
    );
  }
  if (nodes.length > MAX_MATCHES) {
    return fail('too_broad', `匹配到 ${nodes.length} 个元素，范围太宽。`, nodes.length);
  }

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

  const items: CollectItem[] = [];
  const seen = new Set<string>();
  let unique = 0;
  let scanTruncated = false;

  for (const node of nodes) {
    if (performance.now() - started > TIME_BUDGET_MS) {
      scanTruncated = true;
      break;
    }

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

    if (!Object.values(item).some((value) => value !== null && value !== '')) continue;

    if (dedupe) {
      const key = Object.values(item)
        .map((value) => value ?? '')
        .join('\u0000');
      if (seen.has(key)) continue;
      seen.add(key);
    }

    unique += 1;
    if (items.length < limit) items.push(item);
  }

  if (unique === 0) {
    if (scanTruncated) {
      return fail(
        'budget_exhausted',
        `匹配到 ${nodes.length} 个元素，但 2 秒内没有取到可用内容。`,
        nodes.length,
      );
    }
    return fail(
      'empty_text',
      `匹配到 ${nodes.length} 个元素，但没有取到可用文本；内容可能在图片、iframe 或 shadow DOM 里。`,
      nodes.length,
    );
  }

  return {
    ok: true,
    title,
    url,
    selector: listLabel,
    count: nodes.length,
    unique,
    returned: items.length,
    truncated: unique > items.length || scanTruncated,
    scan_truncated: scanTruncated,
    duration_ms: Math.round(performance.now() - started),
    items,
  };
}
export async function scrollCollectContainer(
  request: CollectScrollRequest,
): Promise<CollectScrollResult> {
  const REF_STORE_KEY = '__pagehandRefStoreV1';
  const MAX_ROUNDS = 40;
  const MAX_MS = 25_000;
  const DEFAULT_SETTLE_MS = 600;

  let container: Element | null = null;
  if (request.container_ref) {
    const holder = globalThis as unknown as Record<string, unknown>;
    const store = holder[REF_STORE_KEY] as RefStoreLike | undefined;
    container = store?.byRef.get(request.container_ref)?.deref() ?? null;
    if (!container?.isConnected) {
      return {
        ok: false,
        code: 'ref_stale',
        message: `元素 ${request.container_ref} 已失效，请重新 inspect 获取新的 ref。`,
      };
    }
  } else if (request.container) {
    try {
      container = document.querySelector(request.container);
    } catch {
      return {
        ok: false,
        code: 'selector_invalid',
        message: `选择器「${request.container}」语法无效。`,
      };
    }
    if (!container) {
      return {
        ok: false,
        code: 'not_found',
        message: `页面里没有匹配「${request.container}」的滚动容器。`,
      };
    }
  } else {
    container = document.scrollingElement ?? document.documentElement;
  }

  const page = container === document.scrollingElement || container === document.documentElement;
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
  if (initial.height <= initial.client + 2) {
    return {
      ok: false,
      code: 'no_scroll',
      message: '这个容器没有可纵向滚动的区域；换一个内层列表 selector，或先 inspect 找滚动容器。',
    };
  }

  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const visibleText = (el: Element | null): string =>
    (el as HTMLElement | null)?.innerText ?? el?.textContent ?? '';
  const maxRounds = Math.min(MAX_ROUNDS, Math.max(1, Math.floor(request.maxRounds ?? MAX_ROUNDS)));
  const settleMs = Math.max(0, Math.floor(request.settleMs ?? DEFAULT_SETTLE_MS));
  const started = performance.now();
  let rounds = 0;
  let stable = 0;
  let endMarker: string | null = null;
  let stoppedBy: CollectScrollSummary['stopped_by'] = 'rounds';

  while (rounds < maxRounds && performance.now() - started < MAX_MS) {
    const before = metrics();
    if (page) window.scrollTo(0, before.height);
    else (container as HTMLElement).scrollTop = before.height;
    await sleep(settleMs);
    const after = metrics();
    rounds += 1;

    const text = page ? visibleText(document.body) : visibleText(container);
    const tail = text.slice(-300);
    const match = tail.match(/(暂时没有更多评论|没有更多评论|没有更多了|已经到底|到底了|no more)/i);
    if (match) {
      endMarker = match[0];
      stoppedBy = 'end';
      break;
    }

    const distance = Math.max(0, after.height - after.client - after.top);
    if (distance <= 2 && after.height <= before.height + 1) {
      stable += 1;
      if (stable >= 2) {
        stoppedBy = 'stable';
        break;
      }
    } else {
      stable = 0;
    }
  }

  if (stoppedBy === 'rounds' && performance.now() - started >= MAX_MS) stoppedBy = 'budget';
  const final = metrics();
  // 结束标记比「离底 2px」更可信：列表末尾常有 footer、占位或高度取整误差。
  const atBottom =
    Math.max(0, final.height - final.client - final.top) <= 2 ||
    endMarker !== null ||
    stoppedBy === 'end';
  return {
    ok: true,
    rounds,
    at_bottom: atBottom,
    end_marker: endMarker,
    height: final.height,
    stopped_by: stoppedBy,
  };
}
