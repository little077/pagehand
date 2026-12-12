/**
 * `chrome_api` 的唯一真值源：允许哪些命名空间、哪些方法、读还是写、结果保留哪些字段。
 *
 * 工具执行、门禁判断、`help` 文档三处都从这里取。新增方法必须同时在这张表、字段裁剪、
 * help 文案里登记；只改一处会出现「能调但不裁剪」或「文档里有、实际拒绝」的漂移。
 */

export type ChromeNamespace =
  | 'tabs'
  | 'windows'
  | 'bookmarks'
  | 'history'
  | 'downloads'
  | 'sessions'
  | 'topSites';

/** 第一个参数的类型检查：只挡「明显传错」，完整的参数校验交给 Chrome 自己报错。 */
export type Arg0Kind = 'string' | 'number' | 'object' | 'stringOrArray';

export interface ChromeMethodSpec {
  /** 写操作要过门禁；读操作直接放行。 */
  write?: boolean;
  /** 参数个数区间：把「模型传错参数」变成一条能改的报错，而不是一次白跑的调用。 */
  arity: readonly [number, number];
  arg0?: Arg0Kind;
  /** 结果里保留的字段；数组结果逐项裁剪。省略表示按通用规则处理。 */
  pick?: readonly string[];
  /** 数组结果最多返回多少条，超出的截断并在结果里标记。 */
  limit?: number;
  signature: string;
  params: string;
  example: string;
}

interface NamespaceSpec {
  summary: string;
  /** manifest 里需要的权限；`windows` 不需要单独权限。 */
  permission: string | null;
  methods: Record<string, ChromeMethodSpec>;
}

export const CHROME_API: Record<ChromeNamespace, NamespaceSpec> = {
  tabs: {
    summary: '按条件找已打开的标签页（开关/切换/刷新仍用 tab 工具）',
    permission: 'tabs',
    methods: {
      query: {
        arity: [1, 1],
        arg0: 'object',
        pick: ['id', 'windowId', 'title', 'url', 'active', 'pinned', 'index'],
        limit: 30,
        signature: 'query(queryInfo)',
        params:
          'queryInfo: {active?, currentWindow?, lastFocusedWindow?, url?: string | string[], title?, status?, windowId?, pinned?, index?}',
        example: 'args: [{"url": ["*://github.com/*"], "windowId": 12}]',
      },
      get: {
        arity: [1, 1],
        arg0: 'number',
        pick: ['id', 'windowId', 'title', 'url', 'active', 'pinned', 'index'],
        signature: 'get(tabId)',
        params: 'tabId: number — 来自 list_tabs 或 chrome_api 的 query 结果',
        example: 'args: [123]',
      },
    },
  },

  windows: {
    summary: '列出、新建、调整、关闭浏览器窗口',
    permission: null,
    methods: {
      getAll: {
        arity: [0, 1],
        arg0: 'object',
        pick: ['id', 'focused', 'state', 'type', 'incognito'],
        limit: 20,
        signature: 'getAll(getInfo?)',
        params: 'getInfo?: {populate?: boolean, windowTypes?: ("normal" | "popup")[]}',
        example: 'args: [{"populate": true}]',
      },
      get: {
        arity: [1, 2],
        arg0: 'number',
        pick: ['id', 'focused', 'state', 'type', 'incognito'],
        signature: 'get(windowId, getInfo?)',
        params: 'windowId: number, getInfo?: {populate?: boolean}',
        example: 'args: [12, {"populate": true}]',
      },
      getCurrent: {
        arity: [0, 1],
        arg0: 'object',
        pick: ['id', 'focused', 'state', 'type', 'incognito'],
        signature: 'getCurrent(getInfo?)',
        params: 'getInfo?: {populate?: boolean}',
        example: 'args: []',
      },
      create: {
        write: true,
        arity: [0, 1],
        arg0: 'object',
        pick: ['id', 'focused', 'state', 'type'],
        signature: 'create(createData?)',
        params:
          'createData?: {url?: string | string[], tabId?: number, width?, height?, focused?: boolean, type?: "normal" | "popup"}',
        example: 'args: [{"url": ["https://example.com"], "focused": false}]',
      },
      update: {
        write: true,
        arity: [2, 2],
        arg0: 'number',
        pick: ['id', 'focused', 'state', 'type'],
        signature: 'update(windowId, updateInfo)',
        params: 'updateInfo: {focused?: boolean, state?: "normal" | "minimized" | "maximized"}',
        example: 'args: [12, {"focused": true}]',
      },
      remove: {
        write: true,
        arity: [1, 1],
        arg0: 'number',
        signature: 'remove(windowId)',
        params: 'windowId: number',
        example: 'args: [12]',
      },
    },
  },

  bookmarks: {
    summary: '读目录树、搜索书签，以及新建 / 改名 / 移动 / 删除',
    permission: 'bookmarks',
    methods: {
      getTree: {
        arity: [0, 0],
        limit: 400,
        signature: 'getTree()',
        params: '（无参数）返回整棵书签树，根节点 id 分别是 "0" / "1"（书签栏）/ "2"（其他书签）',
        example: 'args: []',
      },
      getChildren: {
        arity: [1, 1],
        arg0: 'string',
        limit: 200,
        signature: 'getChildren(id)',
        params: 'id: string — 父文件夹 id；"1" 是书签栏，"2" 是其他书签',
        example: 'args: ["1"]',
      },
      get: {
        arity: [1, 1],
        arg0: 'stringOrArray',
        pick: ['id', 'parentId', 'title', 'url', 'dateAdded'],
        limit: 50,
        signature: 'get(idOrIdList)',
        params: 'idOrIdList: string | string[]',
        example: 'args: [["12", "13"]]',
      },
      search: {
        arity: [1, 1],
        arg0: 'stringOrArray',
        pick: ['id', 'parentId', 'title', 'url', 'dateAdded'],
        limit: 50,
        signature: 'search(query)',
        params: 'query: string | {query?: string, url?: string, title?: string}',
        example: 'args: [{"query": "Agent"}]',
      },
      create: {
        write: true,
        arity: [1, 1],
        arg0: 'object',
        pick: ['id', 'parentId', 'title', 'url'],
        signature: 'create(bookmark)',
        params: 'bookmark: {parentId?: string, index?: number, title?: string, url?: string}',
        example: 'args: [{"parentId": "1", "title": "研报"}]  // 不带 url 就是新建文件夹',
      },
      update: {
        write: true,
        arity: [2, 2],
        arg0: 'string',
        pick: ['id', 'parentId', 'title', 'url'],
        signature: 'update(id, changes)',
        params: 'id: string, changes: {title?: string, url?: string}',
        example: 'args: ["12", {"title": "Agent 资料"}]',
      },
      move: {
        write: true,
        arity: [2, 2],
        arg0: 'stringOrArray',
        pick: ['id', 'parentId', 'title', 'url'],
        signature: 'move(idOrIdList, destination)',
        params:
          'idOrIdList: string | string[]（传数组时一次移动多个，只弹一次确认）, destination: {parentId?: string, index?: number}',
        example: 'args: [["12", "13"], {"parentId": "24"}]',
      },
      remove: {
        write: true,
        arity: [1, 1],
        arg0: 'stringOrArray',
        signature: 'remove(idOrIdList)',
        params: 'idOrIdList: string | string[] — 删文件夹会连里面的书签一起删',
        example: 'args: [["12", "13"]]',
      },
    },
  },

  history: {
    summary: '搜索浏览历史与访问次数（只读）',
    permission: 'history',
    methods: {
      search: {
        arity: [1, 1],
        arg0: 'object',
        pick: ['url', 'title', 'lastVisitTime', 'visitCount'],
        limit: 20,
        signature: 'search(query)',
        params:
          'query: {text: string, startTime?: number, endTime?: number, maxResults?: number} — text 必填，可传 "" 表示不限关键词',
        example: 'args: [{"text": "langchain", "maxResults": 20}]',
      },
      getVisits: {
        arity: [1, 1],
        arg0: 'object',
        pick: ['visitId', 'visitTime', 'transition'],
        limit: 20,
        signature: 'getVisits(details)',
        params: 'details: {url: string}',
        example: 'args: [{"url": "https://example.com"}]',
      },
    },
  },

  downloads: {
    summary: '查看下载列表，暂停 / 继续 / 取消 / 新建下载',
    permission: 'downloads',
    methods: {
      search: {
        arity: [1, 1],
        arg0: 'object',
        pick: [
          'id',
          'filename',
          'url',
          'state',
          'bytesReceived',
          'totalBytes',
          'startTime',
          'error',
        ],
        limit: 20,
        signature: 'search(query)',
        params:
          'query: {query?: string[], id?: number, url?, filename?, state?: "in_progress" | "interrupted" | "complete", limit?, orderBy?}',
        example: 'args: [{"state": "complete", "limit": 10}]',
      },
      pause: {
        write: true,
        arity: [1, 1],
        arg0: 'number',
        signature: 'pause(downloadId)',
        params: 'downloadId: number',
        example: 'args: [42]',
      },
      resume: {
        write: true,
        arity: [1, 1],
        arg0: 'number',
        signature: 'resume(downloadId)',
        params: 'downloadId: number',
        example: 'args: [42]',
      },
      cancel: {
        write: true,
        arity: [1, 1],
        arg0: 'number',
        signature: 'cancel(downloadId)',
        params: 'downloadId: number',
        example: 'args: [42]',
      },
      download: {
        write: true,
        arity: [1, 1],
        arg0: 'object',
        pick: ['id', 'filename', 'state', 'url'],
        signature: 'download(options)',
        params: 'options: {url: string, filename?: string, saveAs?: boolean}',
        example: 'args: [{"url": "https://example.com/a.pdf"}]',
      },
    },
  },

  sessions: {
    summary: '最近关闭的标签页 / 窗口，以及恢复它们',
    permission: 'sessions',
    methods: {
      getRecentlyClosed: {
        arity: [0, 1],
        arg0: 'object',
        limit: 10,
        signature: 'getRecentlyClosed(filter?)',
        params: 'filter?: {maxResults?: number}',
        example: 'args: [{"maxResults": 10}]',
      },
      restore: {
        write: true,
        arity: [0, 1],
        arg0: 'string',
        signature: 'restore(sessionId?)',
        params: 'sessionId?: string — 来自 getRecentlyClosed 的结果，不要猜',
        example: 'args: ["session_12"]',
      },
    },
  },

  topSites: {
    summary: '最常访问的站点（只读）',
    permission: 'topSites',
    methods: {
      get: {
        arity: [0, 0],
        pick: ['title', 'url'],
        limit: 20,
        signature: 'get()',
        params: '（无参数）',
        example: 'args: []',
      },
    },
  },
};

/** 批量写操作：`method: "batch"`，`args[0]` 是 `{ops: [{method, args}, ...]}`。 */
export const BATCH_METHOD = 'batch';
export const BATCH_MAX_OPS = 50;
export const BATCHABLE: ChromeNamespace[] = ['bookmarks', 'windows', 'downloads', 'sessions'];

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isChromeNamespace(value: string): value is ChromeNamespace {
  if (FORBIDDEN_KEYS.has(value)) return false;
  return Object.hasOwn(CHROME_API, value);
}

export function namespaceList(): ChromeNamespace[] {
  return Object.keys(CHROME_API) as ChromeNamespace[];
}

export function methodSpec(namespace: ChromeNamespace, method: string): ChromeMethodSpec | null {
  if (FORBIDDEN_KEYS.has(method)) return null;
  const spec = CHROME_API[namespace].methods;
  if (!Object.hasOwn(spec, method)) return null;
  return spec[method] ?? null;
}

export function methodNames(namespace: ChromeNamespace): string[] {
  return Object.keys(CHROME_API[namespace].methods);
}

export function isBatchable(namespace: ChromeNamespace): boolean {
  return BATCHABLE.includes(namespace);
}

/** 写操作要过门禁：单方法看 `write`，批量一定算写。 */
export function isWriteCall(namespace: string, method: string): boolean {
  if (!isChromeNamespace(namespace)) return false;
  if (method === BATCH_METHOD) return isBatchable(namespace);
  return methodSpec(namespace, method)?.write === true;
}

export function permissionOf(namespace: ChromeNamespace): string | null {
  return CHROME_API[namespace].permission;
}

/** 命名空间一句话用途，help 与步骤卡共用。 */
export function namespaceSummary(namespace: ChromeNamespace): string {
  return CHROME_API[namespace].summary;
}

/**
 * 命名空间的中文名。`Record<ChromeNamespace, string>` 保证新增命名空间时这里必须补，
 * 不会静默回退成英文。
 */
const NAMESPACE_LABELS: Record<ChromeNamespace, string> = {
  tabs: '标签页',
  windows: '窗口',
  bookmarks: '书签',
  history: '浏览记录',
  downloads: '下载',
  sessions: '最近关闭的会话',
  topSites: '常访问站点',
};

export function namespaceLabel(namespace: ChromeNamespace): string {
  return NAMESPACE_LABELS[namespace];
}

/**
 * 需要在运行时申请的权限（`optional_permissions`）：安装时不申请，用到再开。
 * `tabs` 不在这里——它在 manifest 的 `permissions` 里，属于基础能力。
 */
export const OPTIONAL_PERMISSION_IDS = [
  'bookmarks',
  'history',
  'downloads',
  'sessions',
  'topSites',
] as const;

export interface OptionalPermission {
  id: string;
  label: string;
  summary: string;
}

export function optionalPermissions(): OptionalPermission[] {
  return OPTIONAL_PERMISSION_IDS.map((id) => {
    const namespace = namespaceList().find((name) => CHROME_API[name].permission === id);
    return {
      id,
      label: namespace ? NAMESPACE_LABELS[namespace] : id,
      summary: namespace ? CHROME_API[namespace].summary : '',
    };
  });
}

/** 权限 id 对应的命名空间中文名，用于「去设置里允许 X」这类提示。 */
export function permissionLabel(permission: string): string {
  return optionalPermissions().find((entry) => entry.id === permission)?.label ?? permission;
}

export interface BatchOp {
  method: string;
  args?: unknown[];
}

export type CallValidation =
  | { ok: true }
  | { ok: false; code: 'not_allowed' | 'invalid_args'; message: string };

function hint(namespace: ChromeNamespace, method: string): string {
  const spec = methodSpec(namespace, method);
  return spec
    ? `签名：chrome.${method}(${spec.params})`
    : `用 chrome_api({namespace:"help", method:"${namespace}"}) 看可用方法。`;
}

function kindOf(value: unknown): string {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  return typeof value;
}

function matchesArg0(value: unknown, kind: Arg0Kind): boolean {
  if (kind === 'object')
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  if (kind === 'stringOrArray') {
    return (
      typeof value === 'string' ||
      (Array.isArray(value) && value.every((item) => typeof item === 'string'))
    );
  }
  return typeof value === kind;
}

const ARG0_LABEL: Record<Arg0Kind, string> = {
  string: '字符串',
  number: '数字',
  object: '对象',
  stringOrArray: '字符串或字符串数组',
};

/** 校验一次调用：命名空间、方法、参数个数、第一个参数的类型；批量逐个校验。 */
export function validateCall(
  namespace: string,
  method: string,
  args: readonly unknown[],
): CallValidation {
  if (!isChromeNamespace(namespace)) {
    return {
      ok: false,
      code: 'not_allowed',
      message: `没有 chrome.${namespace} 这个命名空间。支持：${namespaceList().join(' / ')}。`,
    };
  }

  if (method === BATCH_METHOD) {
    if (!isBatchable(namespace)) {
      return {
        ok: false,
        code: 'not_allowed',
        message: `chrome.${namespace} 不支持 batch；只有 ${BATCHABLE.join(' / ')} 可以批量写。`,
      };
    }
    const ops = readOps(args);
    if (!ops) {
      return {
        ok: false,
        code: 'invalid_args',
        message: `batch 只接受 1 个参数：{"ops": [{"method": "...", "args": [...]}, ...]}，最多 ${BATCH_MAX_OPS} 个。`,
      };
    }
    if (ops.length === 0) {
      return {
        ok: false,
        code: 'invalid_args',
        message: 'batch 的 ops 是空的，没有可以执行的操作。',
      };
    }
    if (ops.length > BATCH_MAX_OPS) {
      return {
        ok: false,
        code: 'invalid_args',
        message: `一次最多 ${BATCH_MAX_OPS} 个操作，收到 ${ops.length} 个；分几批执行，每批都先给用户看方案。`,
      };
    }
    for (const [index, op] of ops.entries()) {
      const spec = methodSpec(namespace, op.method);
      if (!spec) {
        return {
          ok: false,
          code: 'not_allowed',
          message: `第 ${index + 1} 个操作的方法 "${op.method}" 不在 chrome.${namespace} 白名单里。`,
        };
      }
      if (spec.write !== true) {
        return {
          ok: false,
          code: 'not_allowed',
          message: `第 ${index + 1} 个操作是读方法 "${op.method}"，batch 只做写操作；读用单次调用。`,
        };
      }
      const inner = validateSingle(namespace, op.method, spec, op.args ?? []);
      if (!inner.ok) return inner;
    }
    return { ok: true };
  }

  const spec = methodSpec(namespace, method);
  if (!spec) {
    return {
      ok: false,
      code: 'not_allowed',
      message: `chrome.${namespace} 没有 "${method}" 这个方法。可用：${methodNames(namespace).join(' / ')}。`,
    };
  }
  return validateSingle(namespace, method, spec, args);
}

function validateSingle(
  namespace: ChromeNamespace,
  method: string,
  spec: ChromeMethodSpec,
  args: readonly unknown[],
): CallValidation {
  const [min, max] = spec.arity;
  if (args.length < min || args.length > max) {
    const expected = min === max ? `${min} 个` : `${min}～${max} 个`;
    return {
      ok: false,
      code: 'invalid_args',
      message: `chrome.${namespace}.${method} 要 ${expected}参数，收到 ${args.length} 个。${hint(namespace, method)}`,
    };
  }
  if (spec.arg0 && args.length > 0 && !matchesArg0(args[0], spec.arg0)) {
    return {
      ok: false,
      code: 'invalid_args',
      message: `chrome.${namespace}.${method} 的第 1 个参数应该是${ARG0_LABEL[spec.arg0]}，收到 ${kindOf(args[0])}。${hint(namespace, method)}`,
    };
  }
  return { ok: true };
}

/** 从 `args[0]` 里读批量操作；形状不对返回 null，由调用方报 invalid_args。 */
export function readOps(args: readonly unknown[]): BatchOp[] | null {
  if (args.length !== 1) return null;
  const payload = args[0];
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const raw = (payload as { ops?: unknown }).ops;
  if (!Array.isArray(raw)) return null;
  const ops: BatchOp[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    const record = item as { method?: unknown; args?: unknown };
    if (typeof record.method !== 'string') return null;
    const opArgs = record.args === undefined ? [] : record.args;
    if (!Array.isArray(opArgs)) return null;
    ops.push({ method: record.method, args: opArgs });
  }
  return ops;
}
