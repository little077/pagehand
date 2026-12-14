import { idbDone, idbRequest, openSessionDb } from '@/lib/sessions/store';
import { memoryNormKey, sanitizeMemoryContent, validateMemoryDraft } from './retrieve';
import {
  MEMORY_KINDS,
  MEMORY_LOG_LIMIT,
  MEMORY_LOG_STORE,
  MEMORY_MAX_COUNT,
  MemoryError,
  type MemoryKind,
  type MemoryLogEntry,
  type MemoryOrigin,
  type MemoryRecord,
  type MemoryScope,
  type MemorySource,
} from './types';

const MEMORY_STORE = 'memories';

/** 让其他写入方（自动提炼 / 整理）也能发布库变更，触发提示词重建与界面重拉。 */
export function notifyMemoryLibraryChanged(): void {
  publishChange();
}

function isMemoryLogEntry(value: unknown): value is MemoryLogEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === 'string' &&
    typeof entry.at === 'number' &&
    (entry.kind === 'extract' || entry.kind === 'organize') &&
    typeof entry.summary === 'string' &&
    Array.isArray(entry.details) &&
    typeof entry.counts === 'object' &&
    entry.counts !== null
  );
}

/** 按时间倒序读取最近的提炼 / 整理日志。 */
export async function listMemoryLogs(limit = MEMORY_LOG_LIMIT): Promise<MemoryLogEntry[]> {
  const db = await openSessionDb();
  const tx = db.transaction(MEMORY_LOG_STORE, 'readonly');
  let rows: unknown[];
  try {
    rows = await idbRequest<unknown[]>(tx.objectStore(MEMORY_LOG_STORE).getAll());
  } catch {
    return [];
  }
  return rows
    .filter(isMemoryLogEntry)
    .sort((left, right) => right.at - left.at || left.id.localeCompare(right.id))
    .slice(0, Math.max(0, limit));
}

export async function deleteMemoryLogs(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openSessionDb();
  const tx = db.transaction(MEMORY_LOG_STORE, 'readwrite');
  const store = tx.objectStore(MEMORY_LOG_STORE);
  for (const id of ids) store.delete(id);
  await idbDone(tx);
}

let revision = 0;
const listeners = new Set<() => void>();

/**
 * 库的修订号：每次内容类写入（新建 / 编辑 / 启停 / 置顶 / 删除）成功 +1。
 * 常驻段缓存按它判断是否过期；lastUsedAt 的记账不涨修订号，避免一轮对话里反复重建 Agent。
 */
export function memoriesRevision(): number {
  return revision;
}

export function onMemoryLibraryChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publishChange(): void {
  revision += 1;
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      // 订阅方（如往已断开的 Port 推送）失败不能反过来让写库失败。
      console.error('[pagehand] memory library listener failed', error);
    }
  }
}

export function isMemoryRecord(value: unknown): value is MemoryRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    typeof record.content === 'string' &&
    typeof record.kind === 'string' &&
    (MEMORY_KINDS as readonly string[]).includes(record.kind) &&
    typeof record.scope === 'string' &&
    typeof record.pinned === 'boolean' &&
    typeof record.enabled === 'boolean' &&
    (record.origin === 'user' || record.origin === 'model') &&
    typeof record.normKey === 'string' &&
    typeof record.createdAt === 'number' &&
    typeof record.updatedAt === 'number' &&
    typeof record.useCount === 'number'
  );
}

function byUpdatedDesc(left: MemoryRecord, right: MemoryRecord): number {
  return right.updatedAt - left.updatedAt || left.id.localeCompare(right.id);
}

/** 列出全部记忆，按更新时间倒序。停用的也在列表里（设置页要能看到并重新启用）。 */
export async function listMemories(): Promise<MemoryRecord[]> {
  const db = await openSessionDb();
  const tx = db.transaction(MEMORY_STORE, 'readonly');
  const rows = await idbRequest<unknown[]>(tx.objectStore(MEMORY_STORE).getAll());
  return rows.filter(isMemoryRecord).sort(byUpdatedDesc);
}

export async function readMemory(id: string): Promise<MemoryRecord | null> {
  if (!id) return null;
  const db = await openSessionDb();
  const tx = db.transaction(MEMORY_STORE, 'readonly');
  const value = await idbRequest<unknown>(tx.objectStore(MEMORY_STORE).get(id));
  return isMemoryRecord(value) ? value : null;
}

/** 按内容找近似记忆（同 normKey）；门禁据此判断是否该弹「覆盖」确认。 */
export async function findMemoryByContent(content: string): Promise<MemoryRecord | null> {
  const normKey = await memoryNormKey(sanitizeMemoryContent(content));
  const all = await listMemories();
  return all.find((memory) => memory.normKey === normKey) ?? null;
}

export interface SaveMemoryInput {
  /** 传入时表示编辑已有记忆；不传表示新建或按内容去重。 */
  id?: string;
  content?: unknown;
  kind?: unknown;
  scope?: unknown;
  pinned?: boolean;
  enabled?: boolean;
  origin?: MemoryOrigin;
  source?: MemorySource | null;
  /** 遇到已有近似记忆时是否覆盖；默认拒绝并返回 exists。 */
  overwrite?: boolean;
  now?: number;
}

export interface SaveMemoryResult {
  record: MemoryRecord;
  created: boolean;
}

/**
 * 唯一写入口：校验 → 净化 → 去重 / 限额 → 落库 → 修订号 +1。
 * 覆盖已有记忆时保留它的 id、createdAt、origin 与来源。
 */
export async function saveMemory(input: SaveMemoryInput): Promise<SaveMemoryResult> {
  const draft = validateMemoryDraft(input);
  const normKey = await memoryNormKey(draft.content);
  const now = input.now ?? Date.now();
  const all = await listMemories();

  const current = input.id ? (all.find((item) => item.id === input.id) ?? null) : null;
  if (input.id && !current) {
    throw new MemoryError('这条记忆已经不在了，可能刚被删除。', 'not_found');
  }

  const duplicate = all.find((item) => item.normKey === normKey) ?? null;
  if (current && duplicate && duplicate.id !== current.id) {
    throw new MemoryError(
      `已有另一条相同内容的记忆（${duplicate.id}）：「${duplicate.content}」。先删掉或改掉那条，不要存两份。`,
      'exists',
    );
  }

  const editing = current !== null;
  const existing = current ?? duplicate;
  let record: MemoryRecord;
  let created = false;

  if (existing) {
    // 编辑已有记录（带 id）不需要 overwrite；按内容命中已有记录才需要用户确认覆盖。
    if (!editing && input.overwrite !== true) {
      throw new MemoryError(
        `已有近似记忆（${existing.id}）：「${existing.content}」。要让用户确认更新后带 overwrite: true 重调；否则换一条不同的内容。`,
        'exists',
      );
    }
    record = {
      ...existing,
      content: draft.content,
      kind: draft.kind,
      scope: draft.scope,
      pinned: input.pinned ?? existing.pinned,
      enabled: input.enabled ?? existing.enabled,
      origin: existing.origin,
      normKey,
      updatedAt: now,
    };
  } else {
    if (all.length >= MEMORY_MAX_COUNT) {
      throw new MemoryError(
        `记忆已经 ${all.length} 条，达到上限 ${MEMORY_MAX_COUNT}。先在设置页删掉不再用的，再存新的。`,
        'quota_exceeded',
      );
    }
    record = {
      id: crypto.randomUUID(),
      content: draft.content,
      kind: draft.kind,
      scope: draft.scope,
      pinned: input.pinned === true,
      enabled: input.enabled !== false,
      origin: input.origin ?? 'user',
      source: input.source ?? null,
      normKey,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: null,
      useCount: 0,
    };
    created = true;
  }

  const db = await openSessionDb();
  const tx = db.transaction(MEMORY_STORE, 'readwrite');
  tx.objectStore(MEMORY_STORE).put(record);
  await idbDone(tx);
  publishChange();
  return { record, created };
}

/** 只改状态字段（置顶 / 启用）；内容与范围走 saveMemory。 */
export async function setMemoryState(
  id: string,
  patch: { pinned?: boolean; enabled?: boolean },
  now = Date.now(),
): Promise<MemoryRecord> {
  const existing = await readMemory(id);
  if (!existing) throw new MemoryError('这条记忆已经不在了，可能刚被删除。', 'not_found');
  const record: MemoryRecord = {
    ...existing,
    pinned: patch.pinned ?? existing.pinned,
    enabled: patch.enabled ?? existing.enabled,
    updatedAt: now,
  };
  const db = await openSessionDb();
  const tx = db.transaction(MEMORY_STORE, 'readwrite');
  tx.objectStore(MEMORY_STORE).put(record);
  await idbDone(tx);
  publishChange();
  return record;
}

/** 物理删除；不存在返回 false。 */
export async function deleteMemory(id: string): Promise<boolean> {
  if (!id) return false;
  const existing = await readMemory(id);
  if (!existing) return false;
  const db = await openSessionDb();
  const tx = db.transaction(MEMORY_STORE, 'readwrite');
  tx.objectStore(MEMORY_STORE).delete(id);
  await idbDone(tx);
  publishChange();
  return true;
}

/** 使用记账：只更新 lastUsedAt / useCount，不发布变更（不触发提示词重建）。 */
export async function touchMemories(ids: string[], now = Date.now()): Promise<void> {
  const unique = new Set(ids.filter((id) => typeof id === 'string' && id.length > 0));
  if (unique.size === 0) return;
  const targets = (await listMemories()).filter((memory) => unique.has(memory.id));
  if (targets.length === 0) return;
  const db = await openSessionDb();
  const tx = db.transaction(MEMORY_STORE, 'readwrite');
  const store = tx.objectStore(MEMORY_STORE);
  for (const memory of targets) {
    store.put({ ...memory, lastUsedAt: now, useCount: memory.useCount + 1 });
  }
  await idbDone(tx);
}

/** 清空全部记忆（设置页「清除全部记忆」）；整理日志一并清掉。 */
export async function clearMemories(): Promise<void> {
  const db = await openSessionDb();
  const tx = db.transaction([MEMORY_STORE, MEMORY_LOG_STORE], 'readwrite');
  tx.objectStore(MEMORY_STORE).clear();
  tx.objectStore(MEMORY_LOG_STORE).clear();
  await idbDone(tx);
  publishChange();
}

export type { MemoryKind, MemoryScope };
