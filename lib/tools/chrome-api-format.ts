/**
 * `chrome_api` 的模型侧格式化：字段裁剪、条数上限、书签树的可读渲染。
 *
 * 单独成文件的原因和 `tab-format.ts` 一样：这里是纯函数，能脱离浏览器单测；
 * 工具本体只负责调用与错误映射。
 */

import type { ChromeMethodSpec, ChromeNamespace } from './chrome-api-whitelist';

export interface FormattedChromeResult {
  text: string;
  count?: number;
  truncated: boolean;
}

type Record_ = Record<string, unknown>;

function asRecord(value: unknown): Record_ | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record_;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function formatTime(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatBytes(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '';
  if (value < 1024) return `${value} B`;
  const kb = value / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/** 按 pick 表裁剪；pick 省略时原样返回，调用方负责再压成一行。 */
export function pickFields(record: Record_, fields: readonly string[]): Record_ {
  const picked: Record_ = {};
  for (const field of fields) {
    if (record[field] !== undefined) picked[field] = record[field];
  }
  return picked;
}

function limitOf(spec: ChromeMethodSpec, fallback: number): number {
  return typeof spec.limit === 'number' && spec.limit > 0 ? spec.limit : fallback;
}

function truncatedNote(total: number, shown: number): string {
  return `（已截断：共 ${total} 项，只返回前 ${shown} 项。用 search / 指定父目录 / 加时间范围收窄。）`;
}

interface BookmarkNode {
  id?: string;
  parentId?: string;
  title?: string;
  url?: string;
  dateAdded?: number;
  children?: BookmarkNode[];
}

function asNode(value: unknown): BookmarkNode | null {
  return asRecord(value) as BookmarkNode | null;
}

const VERBS: Record<string, string> = {
  query: '查找',
  get: '读取',
  getAll: '列出',
  getCurrent: '读取当前',
  getTree: '读取',
  getChildren: '读取',
  search: '搜索',
  create: '新建',
  update: '更新',
  move: '移动',
  remove: '删除',
  pause: '暂停',
  resume: '继续',
  cancel: '取消',
  download: '下载',
  restore: '恢复',
  getRecentlyClosed: '最近的',
  getVisits: '访问记录',
  batch: '批量执行',
};

const NOUNS: Record<ChromeNamespace, string> = {
  tabs: '标签页',
  windows: '窗口',
  bookmarks: '书签',
  history: '历史',
  downloads: '下载',
  sessions: '会话',
  topSites: '常访问站点',
};

/** 步骤卡上的一句话动作名，例如「读取书签」「搜索历史」。 */
export function describeCall(namespace: ChromeNamespace, method: string): string {
  if (method === 'batch') return `批量${NOUNS[namespace]}操作`;
  return `${VERBS[method] ?? method}${NOUNS[namespace]}`;
}

/**
 * 书签树按缩进渲染：每行 `[id] 标题`，文件夹带子项数。
 * 模型要靠 id 做后续 move / update / remove，所以 id 必须出现；url 只在书签行出现。
 */
function renderTree(nodes: readonly unknown[], limit: number): FormattedChromeResult {
  const lines: string[] = [];
  let count = 0;
  let truncated = false;

  const walk = (items: readonly unknown[], depth: number): void => {
    for (const item of items) {
      const node = asNode(item);
      if (!node) continue;
      count += 1;
      if (count > limit) {
        truncated = true;
      } else {
        const id = text(node.id) || '?';
        const title = text(node.title) || '(无标题)';
        const children = Array.isArray(node.children) ? node.children : [];
        const url = text(node.url);
        const indent = '  '.repeat(depth);
        lines.push(
          url
            ? `${indent}[${id}] ${title} — ${url}`
            : `${indent}[${id}] ${title} (${children.length} 项)`,
        );
      }
      const children = Array.isArray(node.children) ? node.children : [];
      if (children.length > 0) walk(children, depth + 1);
    }
  };

  walk(nodes, 0);
  const text_ = lines.join('\n');
  return {
    text: truncated ? `${text_}\n${truncatedNote(count, lines.length)}` : text_,
    count,
    truncated,
  };
}

function renderRows(rows: string[], total: number, limit: number): FormattedChromeResult {
  const shown = rows.slice(0, limit);
  const truncated = total > shown.length;
  const body = shown.join('\n');
  return {
    text: truncated ? `${body}\n${truncatedNote(total, shown.length)}` : body,
    count: shown.length,
    truncated,
  };
}

function bookmarkRow(value: unknown): string {
  const node = asNode(value);
  if (!node) return '';
  const id = text(node.id) || '?';
  const title = text(node.title) || '(无标题)';
  const url = text(node.url);
  const parent = text(node.parentId);
  const tail = url ? ` — ${url}` : ' (文件夹)';
  return parent ? `[${id}] ${title}${tail} · 父目录 ${parent}` : `[${id}] ${title}${tail}`;
}

function tabRow(value: unknown): string {
  const tab = asRecord(value);
  if (!tab) return '';
  const id = typeof tab.id === 'number' ? tab.id : '?';
  const title = text(tab.title) || '(无标题)';
  const url = text(tab.url);
  const windowId = typeof tab.windowId === 'number' ? tab.windowId : '?';
  const active = tab.active === true ? '当前' : '后台';
  return `[${id}] ${title}${url ? ` — ${url}` : ''} · 窗口 ${windowId} · ${active}`;
}

function windowRow(value: unknown): string {
  const win = asRecord(value);
  if (!win) return '';
  const id = typeof win.id === 'number' ? win.id : '?';
  const tabs = Array.isArray(win.tabs) ? win.tabs.length : null;
  const parts = [`[${id}]`];
  parts.push(win.focused === true ? '前台窗口' : '后台窗口');
  if (typeof win.state === 'string') parts.push(win.state);
  if (tabs !== null) parts.push(`${tabs} 个标签页`);
  return parts.join(' · ');
}

function historyRow(value: unknown, spec: ChromeMethodSpec): string {
  const item = asRecord(value);
  if (!item) return '';
  const picked = pickFields(item, spec.pick ?? []);
  const time = formatTime(picked.lastVisitTime ?? picked.visitTime);
  const title = text(picked.title) || '(无标题)';
  const url = text(picked.url);
  const visits = typeof picked.visitCount === 'number' ? ` · ${picked.visitCount} 次` : '';
  return [time, title, url].filter(Boolean).join(' · ') + visits;
}

function downloadRow(value: unknown): string {
  const item = asRecord(value);
  if (!item) return '';
  const id = typeof item.id === 'number' ? item.id : '?';
  const state = text(item.state) || 'unknown';
  const filename = text(item.filename) || text(item.url) || '(无文件名)';
  const received = formatBytes(item.bytesReceived);
  const total = formatBytes(item.totalBytes);
  const size = total ? `${received || '0 B'} / ${total}` : received;
  const error = text(item.error);
  return [`[${id}] ${state}`, filename, size, error].filter(Boolean).join(' · ');
}

function sessionRow(value: unknown): string {
  const item = asRecord(value);
  if (!item) return '';
  const id = text(item.id) || '?';
  const when = formatTime(item.lastModified);
  const win = asRecord(item.window);
  const tabs = win && Array.isArray(win.tabs) ? win.tabs.length : null;
  const label = win ? `${tabs ?? '?'} 个标签页` : text(asRecord(item.tab)?.title) || '标签页';
  return [`[${id}] ${win ? '窗口' : '标签页'}`, label, when].filter(Boolean).join(' · ');
}

function topSiteRow(value: unknown): string {
  const item = asRecord(value);
  if (!item) return '';
  return `${text(item.title) || '(无标题)'} — ${text(item.url)}`;
}

/** 读方法的结果格式化；返回值已裁剪、已截断。 */
export function formatReadResult(
  namespace: ChromeNamespace,
  method: string,
  data: unknown,
  spec: ChromeMethodSpec,
): FormattedChromeResult {
  const limit = limitOf(spec, 20);

  if (namespace === 'bookmarks' && (method === 'getTree' || method === 'getChildren')) {
    return renderTree(Array.isArray(data) ? data : [data], limit);
  }

  if (Array.isArray(data)) {
    const rows = data.map((item) => {
      switch (namespace) {
        case 'tabs':
          return tabRow(item);
        case 'windows':
          return windowRow(item);
        case 'bookmarks':
          return bookmarkRow(item);
        case 'history':
          return historyRow(item, spec);
        case 'downloads':
          return downloadRow(item);
        case 'sessions':
          return sessionRow(item);
        case 'topSites':
          return topSiteRow(item);
        default:
          return '';
      }
    });
    return renderRows(rows.filter(Boolean), data.length, limit);
  }

  const record = asRecord(data);
  if (!record) return { text: String(data ?? '（无返回值）'), truncated: false };
  const picked = spec.pick ? pickFields(record, spec.pick) : record;
  const single = [tabRow(picked), windowRow(picked), downloadRow(picked)].find(Boolean);
  return { text: single || JSON.stringify(picked), count: 1, truncated: false };
}

/** 写方法的回执：只说「做了什么」，不回整对象。 */
export function formatWriteResult(
  namespace: ChromeNamespace,
  method: string,
  args: readonly unknown[],
  data: unknown,
): FormattedChromeResult {
  const first = args[0];
  const id =
    typeof first === 'number'
      ? `[${first}]`
      : typeof first === 'string'
        ? `[${first}]`
        : Array.isArray(first)
          ? `${first.length} 项`
          : '';

  switch (`${namespace}.${method}`) {
    case 'bookmarks.create': {
      const node = asNode(data);
      const kind = node?.url ? '书签' : '文件夹';
      const nodeId = node?.id ? `[${node.id}]` : '';
      const title = text(node?.title) || '';
      return {
        text: `已新建${kind}${nodeId}${title ? `「${title}」` : ''}`,
        truncated: false,
        count: 1,
      };
    }
    case 'bookmarks.update': {
      const node = asNode(data);
      const title = text(node?.title);
      return { text: `已更新书签${id}${title ? `「${title}」` : ''}`, truncated: false, count: 1 };
    }
    case 'bookmarks.move':
      return {
        text: `已移动 ${id}`,
        truncated: false,
        count: Array.isArray(first) ? first.length : 1,
      };
    case 'bookmarks.remove':
      return {
        text: `已删除 ${id}（不可恢复）`,
        truncated: false,
        count: Array.isArray(first) ? first.length : 1,
      };
    case 'windows.create': {
      const win = asRecord(data);
      const winId = typeof win?.id === 'number' ? `[${win.id}]` : '';
      return { text: `已新建窗口${winId}`, truncated: false, count: 1 };
    }
    case 'windows.update':
      return { text: `已调整窗口${id}`, truncated: false, count: 1 };
    case 'windows.remove':
      return { text: `已关闭窗口${id}`, truncated: false, count: 1 };
    case 'downloads.download': {
      const item = asRecord(data);
      const name = text(item?.filename) || text(item?.url);
      return { text: `已开始下载${name ? `「${name}」` : ''}`, truncated: false, count: 1 };
    }
    case 'downloads.pause':
      return { text: `已暂停下载${id}`, truncated: false, count: 1 };
    case 'downloads.resume':
      return { text: `已继续下载${id}`, truncated: false, count: 1 };
    case 'downloads.cancel':
      return { text: `已取消下载${id}`, truncated: false, count: 1 };
    case 'sessions.restore':
      return { text: '已恢复关闭的会话', truncated: false, count: 1 };
    default:
      return { text: `已执行 ${namespace}.${method}`, truncated: false, count: 1 };
  }
}

export interface BatchOutcome {
  method: string;
  ok: boolean;
  error?: string;
}

/** 批量结果：成功数 + 失败逐条列出（带序号，模型能对应回自己发的那条 op）。 */
export function formatBatchResult(
  namespace: ChromeNamespace,
  outcomes: readonly BatchOutcome[],
): string {
  const failed = outcomes.filter((item) => !item.ok);
  const head = `chrome.${namespace} 批量完成：成功 ${outcomes.length - failed.length} / ${outcomes.length}`;
  if (failed.length === 0) return head;
  const details = failed
    .map((item) => {
      const index = outcomes.indexOf(item) + 1;
      return `  ${index}. ${item.method}：${item.error ?? '失败'}`;
    })
    .join('\n');
  return `${head}\n失败项：\n${details}`;
}
