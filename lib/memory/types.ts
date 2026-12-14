/** 记忆的类型；只用于 UI 分组与模型理解，不参与权限判断。 */
export type MemoryKind = 'preference' | 'profile' | 'fact' | 'site';

/**
 * 记忆的生效范围：
 * - `global`：所有会话都可见；
 * - `site:<host>`：只在对应域名下可见（host 小写、去 www）。
 */
export type MemoryScope = 'global' | `site:${string}`;

/** 谁创建的；只用于展示和追溯。 */
export type MemoryOrigin = 'user' | 'model';

export interface MemorySource {
  sessionId: string;
  evidence?: string;
}

/** 最后一次被后台自动提炼 / 整理改动的记录；用户手动编辑不清空。 */
export interface MemoryAutoInfo {
  kind: 'extract' | 'organize';
  at: number;
  sessionId?: string;
  note?: string;
}

export interface MemoryRecord {
  id: string;
  content: string;
  kind: MemoryKind;
  scope: MemoryScope;
  pinned: boolean;
  enabled: boolean;
  origin: MemoryOrigin;
  source: MemorySource | null;
  /** 归一化内容的 hash，用于去重；同一句话写两次只更新不占两条。 */
  normKey: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
  useCount: number;
  /** 最近一次由自动提炼 / 整理修改的溯源信息。 */
  auto?: MemoryAutoInfo;
  /** 自动停用（不删除）时记下原因。 */
  disabledReason?: string;
  /** 因合并被停用时的目标记录 id。 */
  mergedInto?: string;
}

/** 自动提炼 / 整理输出的操作；应用前会再按当前记忆库校验一次。 */
export type MemoryOp =
  | {
      op: 'add';
      content: string;
      kind: MemoryKind;
      scope: MemoryScope;
      evidence?: string;
    }
  | {
      op: 'update';
      id: string;
      content: string;
      kind: MemoryKind;
      scope: MemoryScope;
    }
  | {
      op: 'merge';
      ids: string[];
      content: string;
      kind: MemoryKind;
      scope: MemoryScope;
    }
  | { op: 'disable'; id: string; reason?: string };

export interface MemoryOpCounts {
  add: number;
  update: number;
  merge: number;
  disable: number;
}

export interface MemoryLogEntry {
  id: string;
  at: number;
  kind: 'extract' | 'organize';
  sessionId?: string;
  summary: string;
  details: string[];
  counts: MemoryOpCounts;
}

export type MemoryErrorCode =
  | 'missing_argument'
  | 'not_found'
  | 'exists'
  | 'too_large'
  | 'invalid_scope'
  | 'invalid_kind'
  | 'sensitive_blocked'
  | 'quota_exceeded'
  | 'io';

export class MemoryError extends Error {
  readonly code: MemoryErrorCode;

  constructor(message: string, code: MemoryErrorCode) {
    super(message);
    this.name = 'MemoryError';
    this.code = code;
  }
}

export const MEMORY_KINDS: readonly MemoryKind[] = ['preference', 'profile', 'fact', 'site'];

export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  preference: '偏好',
  profile: '资料',
  fact: '事实',
  site: '站点笔记',
};

/** 单条正文上限：一句陈述，再长就该写成技能或文件。 */
export const MEMORY_CONTENT_MAX_CHARS = 280;
/** 总条数上限：防止刷爆与常驻成本失控。 */
export const MEMORY_MAX_COUNT = 200;
/** 常驻段最多列多少条。 */
export const MEMORY_PINNED_MAX = 15;
/** 常驻段的 token 预算，用 lib/context/tokens.ts 的估算口径。 */
export const MEMORY_PINNED_TOKEN_BUDGET = 800;
/** search 默认返回条数。 */
export const MEMORY_SEARCH_LIMIT = 5;
/** list 每页条数。 */
export const MEMORY_LIST_LIMIT = 50;
export const MEMORY_QUERY_MAX_CHARS = 80;

/** 自动提炼：一轮至少发生这么多次模型请求才值得多花一次提炼请求。 */
export const MEMORY_EXTRACT_MIN_CALLS = 3;
/** 单次自动提炼最多采纳几个操作。 */
export const MEMORY_EXTRACT_MAX_OPS = 3;
/** 单次「立即整理」最多采纳几个操作。 */
export const MEMORY_ORGANIZE_MAX_OPS = 10;
/** 自动提炼每天最多新增多少条记忆。 */
export const MEMORY_DAILY_ADD_LIMIT = 20;
/** 记忆整理日志最多保留多少条。 */
export const MEMORY_LOG_LIMIT = 50;
/** IndexedDB 里存放自动提炼 / 整理日志的仓库名。 */
export const MEMORY_LOG_STORE = 'memoryLogs';
