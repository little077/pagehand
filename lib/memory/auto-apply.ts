import { idbDone, openSessionDb } from '@/lib/sessions/store';
import { summarizeOps } from './auto';
import { memoryNormKey, sanitizeMemoryContent, validateMemoryDraft } from './retrieve';
import {
  deleteMemoryLogs,
  listMemories,
  listMemoryLogs,
  notifyMemoryLibraryChanged,
} from './store';
import {
  MEMORY_DAILY_ADD_LIMIT,
  MEMORY_LOG_LIMIT,
  MEMORY_LOG_STORE,
  MEMORY_MAX_COUNT,
  type MemoryLogEntry,
  type MemoryOp,
  type MemoryRecord,
} from './types';

const MEMORY_STORE = 'memories';

export interface ApplyMemoryOpsContext {
  kind: 'extract' | 'organize';
  sessionId?: string;
  now?: number;
}

function startOfLocalDay(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

async function addsToday(now: number): Promise<number> {
  const dayStart = startOfLocalDay(now);
  const logs = await listMemoryLogs(MEMORY_LOG_LIMIT);
  return logs
    .filter((entry) => entry.kind === 'extract' && entry.at >= dayStart)
    .reduce((sum, entry) => sum + (entry.counts.add ?? 0), 0);
}

/**
 * 把已经过 normalizeAutoOps 的操作应用到记忆库：
 * - add / update / merge / disable 在一个事务里落盘，并在同一事务写一条整理日志；
 * - add 额外做一次 normKey 精确去重、200 条上限和每日新增上限；
 * - merge 保留第一条并把其余条目停用（记 mergedInto），disable 只停用不物理删除；
 * - 返回写下的日志；没有任何操作真正生效时返回 null。
 */
export async function applyMemoryOps(
  ops: readonly MemoryOp[],
  context: ApplyMemoryOpsContext,
): Promise<MemoryLogEntry | null> {
  if (ops.length === 0) return null;
  const now = context.now ?? Date.now();
  const all = await listMemories();
  const byId = new Map(all.map((record) => [record.id, record]));
  let totalCount = all.length;

  const hasNormKey = (normKey: string, exceptIds: ReadonlySet<string> = new Set()): boolean => {
    for (const record of byId.values()) {
      if (!exceptIds.has(record.id) && record.normKey === normKey) return true;
    }
    return false;
  };

  let addBudget =
    context.kind === 'extract' ? Math.max(0, MEMORY_DAILY_ADD_LIMIT - (await addsToday(now))) : 0;
  const autoBase = {
    kind: context.kind,
    at: now,
    ...(context.sessionId ? { sessionId: context.sessionId } : {}),
  };

  const changed = new Map<string, MemoryRecord>();
  const applied: MemoryOp[] = [];

  for (const op of ops) {
    if (op.op === 'add') {
      if (context.kind !== 'extract' || addBudget <= 0) continue;
      if (totalCount >= MEMORY_MAX_COUNT) continue;
      let draft: ReturnType<typeof validateMemoryDraft>;
      try {
        draft = validateMemoryDraft({ content: op.content, kind: op.kind, scope: op.scope });
      } catch {
        continue;
      }
      const normKey = await memoryNormKey(draft.content);
      if (hasNormKey(normKey)) continue;
      const record: MemoryRecord = {
        id: crypto.randomUUID(),
        content: draft.content,
        kind: draft.kind,
        scope: draft.scope,
        pinned: false,
        enabled: true,
        origin: 'model',
        source: {
          sessionId: context.sessionId ?? 'auto',
          ...(op.evidence ? { evidence: op.evidence } : {}),
        },
        normKey,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: null,
        useCount: 0,
        auto: { ...autoBase, note: '自动提炼' },
      };
      byId.set(record.id, record);
      changed.set(record.id, record);
      applied.push(op);
      totalCount += 1;
      addBudget -= 1;
      continue;
    }

    if (op.op === 'update') {
      const target = byId.get(op.id);
      if (!target || !target.enabled) continue;
      let draft: ReturnType<typeof validateMemoryDraft>;
      try {
        draft = validateMemoryDraft({ content: op.content, kind: op.kind, scope: op.scope });
      } catch {
        continue;
      }
      const normKey = await memoryNormKey(draft.content);
      if (hasNormKey(normKey, new Set([target.id]))) continue;
      const next: MemoryRecord = {
        ...target,
        content: draft.content,
        kind: draft.kind,
        scope: draft.scope,
        normKey,
        updatedAt: now,
        auto: { ...autoBase, note: context.kind === 'organize' ? '整理改写' : '自动提炼更新' },
      };
      byId.set(next.id, next);
      changed.set(next.id, next);
      applied.push(op);
      continue;
    }

    if (op.op === 'merge') {
      const targets = op.ids
        .map((id) => byId.get(id))
        .filter((item): item is MemoryRecord => !!item);
      if (targets.length < 2 || targets.some((item) => !item.enabled)) continue;
      let draft: ReturnType<typeof validateMemoryDraft>;
      try {
        draft = validateMemoryDraft({ content: op.content, kind: op.kind, scope: op.scope });
      } catch {
        continue;
      }
      const normKey = await memoryNormKey(draft.content);
      const mergedIds = new Set(targets.map((item) => item.id));
      if (hasNormKey(normKey, mergedIds)) continue;
      const keeper = targets[0];
      if (!keeper) continue;
      const nextKeeper: MemoryRecord = {
        ...keeper,
        content: draft.content,
        kind: draft.kind,
        scope: draft.scope,
        normKey,
        pinned: targets.some((item) => item.pinned),
        updatedAt: now,
        auto: { ...autoBase, note: '整理合并' },
      };
      byId.set(nextKeeper.id, nextKeeper);
      changed.set(nextKeeper.id, nextKeeper);
      for (const other of targets.slice(1)) {
        const disabled: MemoryRecord = {
          ...other,
          enabled: false,
          disabledReason: `已合并到「${draft.content.slice(0, 24)}」`,
          mergedInto: keeper.id,
          updatedAt: now,
          auto: { ...autoBase, note: '整理合并' },
        };
        byId.set(disabled.id, disabled);
        changed.set(disabled.id, disabled);
      }
      applied.push(op);
      continue;
    }

    if (op.op === 'disable') {
      const target = byId.get(op.id);
      if (!target || !target.enabled) continue;
      const reason = sanitizeMemoryContent(op.reason ?? '');
      const next: MemoryRecord = {
        ...target,
        enabled: false,
        disabledReason: reason || '自动整理停用',
        updatedAt: now,
        auto: { ...autoBase, note: '整理停用' },
      };
      byId.set(next.id, next);
      changed.set(next.id, next);
      applied.push(op);
    }
  }

  if (applied.length === 0) return null;

  const { counts, summary, details } = summarizeOps(applied, byId);
  const log: MemoryLogEntry = {
    id: crypto.randomUUID(),
    at: now,
    kind: context.kind,
    ...(context.sessionId ? { sessionId: context.sessionId } : {}),
    summary,
    details,
    counts,
  };

  const db = await openSessionDb();
  const tx = db.transaction([MEMORY_STORE, MEMORY_LOG_STORE], 'readwrite');
  const memoryStore = tx.objectStore(MEMORY_STORE);
  for (const record of changed.values()) memoryStore.put(record);
  tx.objectStore(MEMORY_LOG_STORE).put(log);
  await idbDone(tx);
  notifyMemoryLibraryChanged();

  // 日志最多留 MEMORY_LOG_LIMIT 条，超出的旧记录删掉（单独事务，失败不影响主结果）。
  try {
    const logs = await listMemoryLogs(MEMORY_LOG_LIMIT + 50);
    const stale = logs.slice(MEMORY_LOG_LIMIT).map((entry) => entry.id);
    if (stale.length > 0) await deleteMemoryLogs(stale);
  } catch {
    // 清理旧日志失败不影响本次写入。
  }
  return log;
}
