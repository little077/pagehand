import { browser } from 'wxt/browser';
import { normalizeCustomHeaders } from '@/lib/config/custom-headers';
import {
  normalizeSearchSettings,
  SEARCH_SETTINGS_STORAGE_KEY,
  saveSearchSettings,
} from '@/lib/config/search';
import { CONFIG_STORAGE_KEY, loadConfig, saveConfig } from '@/lib/config/storage';
import {
  normalizeUiSettings,
  saveUiSettings,
  UI_SETTINGS_STORAGE_KEY,
} from '@/lib/config/ui-settings';
import type { FlowRun } from '@/lib/flow/types';
import type { ProviderConfig } from '@/lib/ipc/protocol';
import { isMemoryRecord, listMemories, notifyMemoryLibraryChanged } from '@/lib/memory/store';
import type { MemoryRecord } from '@/lib/memory/types';
import type { StoredArtifact } from '@/lib/sessions/artifacts';
import { isSessionRecord, type SessionRecord, toSessionSummary } from '@/lib/sessions/record';
import { idbDone, idbRequest, openSessionDb, VFS_TOMBSTONE_STORE } from '@/lib/sessions/store';
import { notifySkillLibraryChanged } from '@/lib/skills/store';
import {
  DELIVERABLE_DIR,
  LIBRARY_SCOPE,
  normalizeVfsPath,
  vfsKey,
  WORK_DIR,
} from '@/lib/vfs/paths';
import { VFS_DIR_MIME, type VfsEntry } from '@/lib/vfs/types';
import { unpackBackupArchive } from './archive';
import { bytesToBase64 } from './binary';
import {
  attachmentPayloadKey,
  type BackupAttachmentMeta,
  type BackupBlobMeta,
  type BackupCredentialsPayload,
  type BackupSettingsPayload,
  blobPayloadKey,
  CONFIG_PAYLOAD_FILE,
  CREDENTIALS_PAYLOAD_FILE,
  decodeVfsBlob,
  LIBRARY_PAYLOAD_FILE,
  MEMORIES_PAYLOAD_FILE,
  pathUnder,
  type SessionBackupPayload,
  safeAttachmentId,
  safeBlobId,
  safeSessionId,
  sessionIdFromPayloadKey,
} from './payload';
import {
  BACKUP_CATEGORIES,
  BACKUP_FORMAT_VERSION,
  type BackupCategory,
  type BackupCategoryResult,
  BackupError,
  type BackupManifest,
  type BackupRestoreResult,
  type RestorePlan,
  type RestoreStrategy,
} from './types';

const SESSION_STORE = 'sessions';
const META_STORE = 'sessionMeta';
const ATTACHMENT_STORE = 'attachments';
const LINK_STORE = 'sessionAttachments';
const ARTIFACT_STORE = 'artifacts';
const FLOW_STORE = 'flows';
const VFS_STORE = 'vfs';
const VFS_BLOB_STORE = 'vfsBlobs';
const MEMORY_STORE = 'memories';
const LIBRARY_ROOTS = ['skills', 'profile'] as const;

const decoder = new TextDecoder();

export interface PreparedBackupRestore {
  manifest: BackupManifest;
  strategy: RestoreStrategy;
  categories: Set<BackupCategory>;
  files: Record<string, Uint8Array>;
  sessions: Map<string, SessionBackupPayload>;
  library?: { entries: VfsEntry[]; blobs: BackupBlobMeta[] };
  memories?: MemoryRecord[];
  settings?: BackupSettingsPayload;
  credentials?: BackupCredentialsPayload;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseJsonFile<T>(files: Record<string, Uint8Array>, key: string): T {
  const bytes = files[key];
  if (!bytes) throw new BackupError('corrupt', `Missing payload file: ${key}`);
  try {
    return JSON.parse(decoder.decode(bytes)) as T;
  } catch {
    throw new BackupError('corrupt', `Invalid JSON in ${key}`);
  }
}

function parseAttachmentMeta(raw: unknown): BackupAttachmentMeta {
  if (
    !isRecord(raw) ||
    !safeAttachmentId(raw.id) ||
    typeof raw.mimeType !== 'string' ||
    !isFiniteNumber(raw.size) ||
    !isFiniteNumber(raw.createdAt)
  ) {
    throw new BackupError('corrupt', 'Invalid attachment metadata');
  }
  return {
    id: raw.id,
    mimeType: raw.mimeType,
    size: raw.size,
    createdAt: raw.createdAt,
  };
}

function parseBlobMeta(raw: unknown): BackupBlobMeta {
  if (
    !isRecord(raw) ||
    !safeBlobId(raw.id) ||
    (raw.encoding !== 'text' && raw.encoding !== 'binary') ||
    !isFiniteNumber(raw.createdAt)
  ) {
    throw new BackupError('corrupt', 'Invalid blob metadata');
  }
  return { id: raw.id, encoding: raw.encoding, createdAt: raw.createdAt };
}

function parseVfsEntry(
  raw: unknown,
  scope: string,
  allowedPrefixes: readonly string[],
): VfsEntry | null {
  if (!isRecord(raw)) throw new BackupError('corrupt', 'Invalid VFS entry');
  if (raw.kind !== 'text' && raw.kind !== 'binary' && raw.kind !== 'dir') {
    throw new BackupError('corrupt', 'Invalid VFS entry kind');
  }
  if (typeof raw.path !== 'string') throw new BackupError('corrupt', 'Invalid VFS path');
  let path: string;
  try {
    path = normalizeVfsPath(raw.path);
  } catch {
    throw new BackupError('corrupt', 'Invalid VFS path');
  }
  if (!allowedPrefixes.some((dir) => pathUnder(path, dir))) return null;
  if (
    !isFiniteNumber(raw.bytes) ||
    !isFiniteNumber(raw.createdAt) ||
    !isFiniteNumber(raw.updatedAt)
  ) {
    throw new BackupError('corrupt', 'Invalid VFS timestamps');
  }
  const kind = raw.kind;
  let contentId = '';
  if (kind !== 'dir') {
    if (!safeBlobId(raw.contentId)) {
      throw new BackupError('corrupt', 'Invalid VFS content id');
    }
    contentId = raw.contentId;
  }
  const mime =
    typeof raw.mime === 'string'
      ? raw.mime
      : kind === 'dir'
        ? VFS_DIR_MIME
        : 'application/octet-stream';
  const source =
    raw.source === 'fetch' ||
    raw.source === 'model' ||
    raw.source === 'tool' ||
    raw.source === 'upload'
      ? raw.source
      : 'model';
  const previousPaths = Array.isArray(raw.previousPaths)
    ? raw.previousPaths.filter((item): item is string => typeof item === 'string')
    : undefined;
  return {
    key: vfsKey(scope, path),
    sessionId: scope,
    path,
    mime,
    bytes: raw.bytes,
    kind,
    contentId,
    source,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    ...(raw.toolState !== undefined ? { toolState: raw.toolState } : {}),
    ...(previousPaths?.length ? { previousPaths } : {}),
  };
}

function validateBlobFiles(
  blobMetas: BackupBlobMeta[],
  entries: VfsEntry[],
  files: Record<string, Uint8Array>,
): Map<string, BackupBlobMeta> {
  const map = new Map<string, BackupBlobMeta>();
  for (const meta of blobMetas) {
    if (!files[blobPayloadKey(meta.id)]) {
      throw new BackupError('corrupt', `Missing blob payload: ${meta.id}`);
    }
    map.set(meta.id, meta);
  }
  for (const entry of entries) {
    if (entry.kind === 'dir') continue;
    if (!map.has(entry.contentId) || !files[blobPayloadKey(entry.contentId)]) {
      throw new BackupError('corrupt', `Missing blob for ${entry.path}`);
    }
  }
  return map;
}

function parseArtifact(raw: unknown, sessionId: string): StoredArtifact {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.text !== 'string') {
    throw new BackupError('corrupt', 'Invalid artifact');
  }
  const kinds = ['tool_result', 'user_attachment', 'page', 'pdf', 'model_output'];
  const kind = typeof raw.kind === 'string' && kinds.includes(raw.kind) ? raw.kind : 'tool_result';
  return {
    id: raw.id,
    sessionId,
    kind: kind as StoredArtifact['kind'],
    ...(typeof raw.tool === 'string' ? { tool: raw.tool } : {}),
    text: raw.text,
    chars: isFiniteNumber(raw.chars) ? raw.chars : raw.text.length,
    tokens: isFiniteNumber(raw.tokens) ? raw.tokens : 0,
    createdAt: isFiniteNumber(raw.createdAt) ? raw.createdAt : 0,
    ...(isRecord(raw.meta) ? { meta: raw.meta } : {}),
  };
}

function parseFlowRun(raw: unknown, sessionId: string): FlowRun {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    !isFiniteNumber(raw.updatedAt) ||
    !Array.isArray(raw.stages) ||
    !Array.isArray(raw.events)
  ) {
    throw new BackupError('corrupt', 'Invalid flow record');
  }
  return { ...raw, sessionId } as unknown as FlowRun;
}

function parseSessionPayload(
  id: string,
  raw: unknown,
  files: Record<string, Uint8Array>,
  allowedPrefixes: readonly string[],
): SessionBackupPayload {
  if (!isRecord(raw)) throw new BackupError('corrupt', 'Invalid session payload');
  if (!isSessionRecord(raw.record) || raw.record.id !== id) {
    throw new BackupError('corrupt', 'Invalid session record');
  }
  const record: Record<string, unknown> = { ...raw.record };
  delete record.debugTrace;

  if (!Array.isArray(raw.attachments)) throw new BackupError('corrupt', 'Invalid attachments');
  const attachments: BackupAttachmentMeta[] = [];
  const seenAttachments = new Set<string>();
  for (const item of raw.attachments) {
    const meta = parseAttachmentMeta(item);
    if (!files[attachmentPayloadKey(meta.id)]) {
      throw new BackupError('corrupt', `Missing attachment payload: ${meta.id}`);
    }
    if (seenAttachments.has(meta.id)) continue;
    seenAttachments.add(meta.id);
    attachments.push(meta);
  }

  if (!Array.isArray(raw.artifacts)) throw new BackupError('corrupt', 'Invalid artifacts');
  const artifacts = raw.artifacts.map((item) => parseArtifact(item, id));

  if (!Array.isArray(raw.flows)) throw new BackupError('corrupt', 'Invalid flows');
  const flows = raw.flows.map((item) => parseFlowRun(item, id));

  if (!Array.isArray(raw.vfsBlobs)) throw new BackupError('corrupt', 'Invalid VFS blobs');
  const blobMetas = raw.vfsBlobs.map(parseBlobMeta);

  if (!Array.isArray(raw.vfsEntries)) throw new BackupError('corrupt', 'Invalid VFS entries');
  const entryMap = new Map<string, VfsEntry>();
  for (const item of raw.vfsEntries) {
    const entry = parseVfsEntry(item, id, allowedPrefixes);
    if (entry) entryMap.set(entry.key, entry);
  }
  const vfsEntries = [...entryMap.values()].sort((a, b) => a.path.localeCompare(b.path));
  validateBlobFiles(blobMetas, vfsEntries, files);

  const vfsTombstones: SessionBackupPayload['vfsTombstones'] = [];
  if (raw.vfsTombstones !== undefined && !Array.isArray(raw.vfsTombstones)) {
    throw new BackupError('corrupt', 'Invalid VFS tombstones');
  }
  for (const item of raw.vfsTombstones ?? []) {
    if (!isRecord(item) || typeof item.path !== 'string' || !isFiniteNumber(item.deletedAt)) {
      throw new BackupError('corrupt', 'Invalid VFS tombstone');
    }
    let path: string;
    try {
      path = normalizeVfsPath(item.path);
    } catch {
      throw new BackupError('corrupt', 'Invalid VFS tombstone path');
    }
    if (!allowedPrefixes.some((dir) => pathUnder(path, dir))) continue;
    vfsTombstones.push({ path, deletedAt: item.deletedAt });
  }

  return {
    record,
    attachments,
    artifacts,
    flows,
    vfsEntries,
    vfsBlobs: blobMetas,
    vfsTombstones,
  };
}

function parseLibraryPayload(
  raw: unknown,
  files: Record<string, Uint8Array>,
): { entries: VfsEntry[]; blobs: BackupBlobMeta[] } {
  if (!isRecord(raw)) throw new BackupError('corrupt', 'Invalid library payload');
  if (!Array.isArray(raw.entries) || !Array.isArray(raw.blobs)) {
    throw new BackupError('corrupt', 'Invalid library payload');
  }
  const blobMetas = raw.blobs.map(parseBlobMeta);
  const entryMap = new Map<string, VfsEntry>();
  for (const item of raw.entries) {
    const entry = parseVfsEntry(item, LIBRARY_SCOPE, LIBRARY_ROOTS);
    if (entry) entryMap.set(entry.key, entry);
  }
  const entries = [...entryMap.values()].sort((a, b) => a.path.localeCompare(b.path));
  validateBlobFiles(blobMetas, entries, files);
  return { entries, blobs: blobMetas };
}

function parseSettingsPayload(raw: unknown): BackupSettingsPayload {
  if (!isRecord(raw)) throw new BackupError('corrupt', 'Invalid settings payload');
  const payload: BackupSettingsPayload = {};
  if (raw.ui !== undefined) payload.ui = raw.ui;
  if (raw.search !== undefined) payload.search = raw.search;
  if (raw.provider !== undefined) {
    if (!isRecord(raw.provider)) throw new BackupError('corrupt', 'Invalid provider settings');
    payload.provider = raw.provider;
  }
  return payload;
}

function parseCredentialsPayload(raw: unknown): BackupCredentialsPayload {
  if (!isRecord(raw)) throw new BackupError('corrupt', 'Invalid credentials payload');
  const headers = normalizeCustomHeaders(raw.headers);
  return {
    ...(typeof raw.apiKey === 'string' && raw.apiKey ? { apiKey: raw.apiKey } : {}),
    ...(headers ? { headers } : {}),
  };
}

async function prepareBackupRestore(
  zipBytes: Uint8Array,
  plan: RestorePlan,
): Promise<PreparedBackupRestore> {
  const bundle = await unpackBackupArchive(zipBytes, plan.password);
  const { manifest, files } = bundle;
  if (manifest.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new BackupError('unsupportedVersion', 'Unsupported backup format version');
  }

  const requested = new Set(
    plan.categories.filter((category) => BACKUP_CATEGORIES.includes(category)),
  );
  const categories = new Set<BackupCategory>();
  for (const category of requested) {
    if (manifest.categories[category].included) categories.add(category);
  }
  if (categories.size === 0) {
    throw new BackupError('corrupt', '备份里没有所选分类的内容。');
  }

  const sessions = new Map<string, SessionBackupPayload>();
  if (categories.has('sessions')) {
    const allowedPrefixes: string[] = [];
    if (manifest.categories.sessions.files) allowedPrefixes.push(DELIVERABLE_DIR);
    if (manifest.categories.sessions.cache) allowedPrefixes.push(WORK_DIR);
    for (const key of Object.keys(files)) {
      const id = sessionIdFromPayloadKey(key);
      if (!id || !safeSessionId(id)) continue;
      const raw = parseJsonFile<unknown>(files, key);
      sessions.set(id, parseSessionPayload(id, raw, files, allowedPrefixes));
    }
  }

  const library = categories.has('library')
    ? parseLibraryPayload(parseJsonFile<unknown>(files, LIBRARY_PAYLOAD_FILE), files)
    : undefined;

  let memories: MemoryRecord[] | undefined;
  if (categories.has('memories')) {
    const file = parseJsonFile<unknown>(files, MEMORIES_PAYLOAD_FILE);
    const rows = isRecord(file) && Array.isArray(file.memories) ? file.memories : null;
    if (!rows) throw new BackupError('corrupt', 'Invalid memories payload');
    memories = rows.filter(isMemoryRecord);
  }

  const settings = categories.has('settings')
    ? parseSettingsPayload(parseJsonFile<unknown>(files, CONFIG_PAYLOAD_FILE))
    : undefined;
  const credentials = categories.has('credentials')
    ? parseCredentialsPayload(parseJsonFile<unknown>(files, CREDENTIALS_PAYLOAD_FILE))
    : undefined;

  return {
    manifest,
    strategy: plan.strategy,
    categories,
    files,
    sessions,
    ...(library ? { library } : {}),
    ...(memories ? { memories } : {}),
    ...(settings ? { settings } : {}),
    ...(credentials ? { credentials } : {}),
  };
}

// ─── 应用恢复 ───

function isVfsEntryLike(value: unknown): value is VfsEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.key === 'string' &&
    typeof value.sessionId === 'string' &&
    typeof value.path === 'string' &&
    typeof value.kind === 'string' &&
    typeof value.contentId === 'string' &&
    typeof value.updatedAt === 'number'
  );
}

function isTombstoneLike(
  value: unknown,
): value is { key: string; sessionId: string; path: string; deletedAt: number } {
  if (!isRecord(value)) return false;
  return (
    typeof value.key === 'string' &&
    typeof value.sessionId === 'string' &&
    typeof value.path === 'string' &&
    typeof value.deletedAt === 'number'
  );
}

async function readStore(db: IDBDatabase, name: string): Promise<unknown[]> {
  const tx = db.transaction(name, 'readonly');
  return idbRequest<unknown[]>(tx.objectStore(name).getAll());
}

async function pruneOrphanBlobs(db: IDBDatabase): Promise<void> {
  const entries = (await readStore(db, VFS_STORE)).filter(isVfsEntryLike);
  const used = new Set(
    entries.filter((entry) => entry.kind !== 'dir').map((entry) => entry.contentId),
  );
  const tx = db.transaction(VFS_BLOB_STORE, 'readwrite');
  const blobStore = tx.objectStore(VFS_BLOB_STORE);
  const keys = await idbRequest<IDBValidKey[]>(blobStore.getAllKeys());
  for (const key of keys) {
    if (typeof key === 'string' && !used.has(key)) blobStore.delete(key);
  }
  await idbDone(tx);
}

interface SessionWriteContext {
  existingFlows: Map<string, number>;
  existingVfs: Map<string, VfsEntry>;
  existingTombs: Map<string, number>;
}

function writeSessionBundleSync(
  tx: IDBTransaction,
  id: string,
  payload: SessionBackupPayload,
  files: Record<string, Uint8Array>,
  ctx?: SessionWriteContext,
): void {
  const sessions = tx.objectStore(SESSION_STORE);
  const meta = tx.objectStore(META_STORE);
  const attachments = tx.objectStore(ATTACHMENT_STORE);
  const links = tx.objectStore(LINK_STORE);
  const artifacts = tx.objectStore(ARTIFACT_STORE);
  const flows = tx.objectStore(FLOW_STORE);
  const vfs = tx.objectStore(VFS_STORE);
  const blobStore = tx.objectStore(VFS_BLOB_STORE);
  const tombstones = tx.objectStore(VFS_TOMBSTONE_STORE);

  sessions.put(payload.record);
  meta.put(toSessionSummary(payload.record as unknown as SessionRecord));

  for (const attachment of payload.attachments) {
    const bytes = files[attachmentPayloadKey(attachment.id)];
    if (!bytes) continue;
    attachments.put({
      id: attachment.id,
      mimeType: attachment.mimeType,
      size: attachment.size,
      createdAt: attachment.createdAt,
      data: bytesToBase64(bytes),
    });
    links.put({ key: `${id}::${attachment.id}`, sessionId: id, attachmentId: attachment.id });
  }

  for (const artifact of payload.artifacts) artifacts.put(artifact);

  for (const flow of payload.flows) {
    if (ctx) {
      const localUpdated = ctx.existingFlows.get(flow.id);
      if (localUpdated !== undefined && localUpdated >= flow.updatedAt) continue;
    }
    flows.put(flow);
  }

  for (const entry of payload.vfsEntries) {
    if (ctx) {
      const local = ctx.existingVfs.get(entry.key);
      if (local && (local.kind !== entry.kind || local.updatedAt >= entry.updatedAt)) continue;
    }
    vfs.put(entry);
  }
  for (const blobMeta of payload.vfsBlobs) {
    const bytes = files[blobPayloadKey(blobMeta.id)];
    if (bytes) blobStore.put(decodeVfsBlob(blobMeta, bytes));
  }
  for (const tombstone of payload.vfsTombstones) {
    if (ctx?.existingVfs.has(vfsKey(id, tombstone.path))) continue;
    const local = ctx?.existingTombs.get(vfsKey(id, tombstone.path));
    if (local !== undefined && local >= tombstone.deletedAt) continue;
    tombstones.put({
      key: vfsKey(id, tombstone.path),
      sessionId: id,
      path: tombstone.path,
      deletedAt: tombstone.deletedAt,
    });
  }
}

async function applySessions(prepared: PreparedBackupRestore): Promise<BackupCategoryResult> {
  const db = await openSessionDb();
  const entries = [...prepared.sessions.entries()];
  const storeNames = [
    SESSION_STORE,
    META_STORE,
    ATTACHMENT_STORE,
    LINK_STORE,
    ARTIFACT_STORE,
    FLOW_STORE,
    VFS_STORE,
    VFS_BLOB_STORE,
    VFS_TOMBSTONE_STORE,
  ];
  let written = 0;
  let skipped = 0;

  if (prepared.strategy === 'replace') {
    const clearedPrefixes: string[] = [];
    if (prepared.manifest.categories.sessions.files) clearedPrefixes.push(DELIVERABLE_DIR);
    if (prepared.manifest.categories.sessions.cache) clearedPrefixes.push(WORK_DIR);
    const existingVfs = (await readStore(db, VFS_STORE)).filter(isVfsEntryLike);
    const existingTombs = (await readStore(db, VFS_TOMBSTONE_STORE)).filter(isTombstoneLike);

    const tx = db.transaction(storeNames, 'readwrite');
    for (const name of [
      SESSION_STORE,
      META_STORE,
      ATTACHMENT_STORE,
      LINK_STORE,
      ARTIFACT_STORE,
      FLOW_STORE,
    ]) {
      tx.objectStore(name).clear();
    }
    for (const entry of existingVfs) {
      if (entry.sessionId === LIBRARY_SCOPE) continue;
      if (!clearedPrefixes.some((prefix) => pathUnder(entry.path, prefix))) continue;
      tx.objectStore(VFS_STORE).delete(entry.key);
    }
    for (const tombstone of existingTombs) {
      if (tombstone.sessionId === LIBRARY_SCOPE) continue;
      if (!clearedPrefixes.some((prefix) => pathUnder(tombstone.path, prefix))) continue;
      tx.objectStore(VFS_TOMBSTONE_STORE).delete(tombstone.key);
    }
    for (const [id, payload] of entries) {
      writeSessionBundleSync(tx, id, payload, prepared.files);
      written += 1;
    }
    await idbDone(tx);
    await pruneOrphanBlobs(db);
    return { written, skipped };
  }

  const existingSessions = new Map<string, number>();
  for (const row of await readStore(db, SESSION_STORE)) {
    if (isRecord(row) && typeof row.id === 'string' && isFiniteNumber(row.updatedAt)) {
      existingSessions.set(row.id, row.updatedAt);
    }
  }
  const existingFlows = new Map<string, number>();
  for (const row of await readStore(db, FLOW_STORE)) {
    if (isRecord(row) && typeof row.id === 'string' && isFiniteNumber(row.updatedAt)) {
      existingFlows.set(row.id, row.updatedAt);
    }
  }
  const existingVfs = new Map<string, VfsEntry>();
  for (const row of await readStore(db, VFS_STORE)) {
    if (isVfsEntryLike(row)) existingVfs.set(row.key, row);
  }
  const existingTombs = new Map<string, number>();
  for (const row of await readStore(db, VFS_TOMBSTONE_STORE)) {
    if (isTombstoneLike(row)) existingTombs.set(row.key, row.deletedAt);
  }
  const ctx: SessionWriteContext = { existingFlows, existingVfs, existingTombs };

  const writes: [string, SessionBackupPayload][] = [];
  for (const [id, payload] of entries) {
    const record = payload.record as unknown as SessionRecord;
    const localUpdated = existingSessions.get(id);
    if (localUpdated !== undefined && localUpdated >= record.updatedAt) {
      skipped += 1;
      continue;
    }
    writes.push([id, payload]);
  }

  if (writes.length > 0) {
    const tx = db.transaction(storeNames, 'readwrite');
    for (const [id, payload] of writes) {
      writeSessionBundleSync(tx, id, payload, prepared.files, ctx);
      written += 1;
    }
    await idbDone(tx);
  }
  return { written, skipped };
}

async function applyLibrary(prepared: PreparedBackupRestore): Promise<BackupCategoryResult> {
  const payload = prepared.library;
  if (!payload) return { written: 0, skipped: 0 };
  const db = await openSessionDb();
  const blobMetas = new Map(payload.blobs.map((item) => [item.id, item]));
  let written = 0;
  let skipped = 0;

  if (prepared.strategy === 'replace') {
    const existingVfs = (await readStore(db, VFS_STORE)).filter(isVfsEntryLike);
    const existingTombs = (await readStore(db, VFS_TOMBSTONE_STORE)).filter(isTombstoneLike);
    const tx = db.transaction([VFS_STORE, VFS_BLOB_STORE, VFS_TOMBSTONE_STORE], 'readwrite');
    const vfs = tx.objectStore(VFS_STORE);
    const tombstones = tx.objectStore(VFS_TOMBSTONE_STORE);
    for (const entry of existingVfs) {
      if (entry.sessionId !== LIBRARY_SCOPE) continue;
      if (!LIBRARY_ROOTS.some((root) => pathUnder(entry.path, root))) continue;
      vfs.delete(entry.key);
    }
    for (const tombstone of existingTombs) {
      if (tombstone.sessionId !== LIBRARY_SCOPE) continue;
      if (!LIBRARY_ROOTS.some((root) => pathUnder(tombstone.path, root))) continue;
      tombstones.delete(tombstone.key);
    }
    for (const entry of payload.entries) vfs.put(entry);
    const blobStore = tx.objectStore(VFS_BLOB_STORE);
    for (const meta of payload.blobs) {
      const bytes = prepared.files[blobPayloadKey(meta.id)];
      if (bytes) blobStore.put(decodeVfsBlob(meta, bytes));
    }
    await idbDone(tx);
    await pruneOrphanBlobs(db);
    written = payload.entries.filter((entry) => entry.kind !== 'dir').length;
    notifySkillLibraryChanged();
    return { written, skipped };
  }

  const existing = new Map<string, VfsEntry>();
  for (const entry of (await readStore(db, VFS_STORE)).filter(isVfsEntryLike)) {
    if (entry.sessionId === LIBRARY_SCOPE) existing.set(entry.key, entry);
  }
  const tx = db.transaction([VFS_STORE, VFS_BLOB_STORE], 'readwrite');
  const vfs = tx.objectStore(VFS_STORE);
  const blobStore = tx.objectStore(VFS_BLOB_STORE);
  for (const entry of payload.entries) {
    const local = existing.get(entry.key);
    if (local && (local.kind !== entry.kind || local.updatedAt >= entry.updatedAt)) {
      if (entry.kind !== 'dir') skipped += 1;
      continue;
    }
    vfs.put(entry);
    if (entry.kind !== 'dir') {
      const meta = blobMetas.get(entry.contentId);
      const bytes = prepared.files[blobPayloadKey(entry.contentId)];
      if (meta && bytes) blobStore.put(decodeVfsBlob(meta, bytes));
      written += 1;
    }
  }
  await idbDone(tx);
  if (written > 0) notifySkillLibraryChanged();
  return { written, skipped };
}

async function applyMemories(prepared: PreparedBackupRestore): Promise<BackupCategoryResult> {
  const incoming = prepared.memories ?? [];
  const db = await openSessionDb();
  if (prepared.strategy === 'replace') {
    const tx = db.transaction(MEMORY_STORE, 'readwrite');
    const store = tx.objectStore(MEMORY_STORE);
    store.clear();
    for (const memory of incoming) store.put(memory);
    await idbDone(tx);
    notifyMemoryLibraryChanged();
    return { written: incoming.length, skipped: 0 };
  }

  const existing = new Map((await listMemories()).map((memory) => [memory.id, memory]));
  const toPut: MemoryRecord[] = [];
  let skipped = 0;
  for (const memory of incoming) {
    const local = existing.get(memory.id);
    if (local && local.updatedAt >= memory.updatedAt) {
      skipped += 1;
      continue;
    }
    toPut.push(memory);
  }
  if (toPut.length > 0) {
    const tx = db.transaction(MEMORY_STORE, 'readwrite');
    const store = tx.objectStore(MEMORY_STORE);
    for (const memory of toPut) store.put(memory);
    await idbDone(tx);
    notifyMemoryLibraryChanged();
  }
  return { written: toPut.length, skipped };
}

function safeProviderDraft(value: unknown): Omit<ProviderConfig, 'apiKey'> | null {
  if (!isRecord(value)) return null;
  const { presetId, baseUrl, modelId, supportsImages, contextWindow, maxOutputTokens } = value;
  if (typeof presetId !== 'string' || typeof baseUrl !== 'string' || typeof modelId !== 'string') {
    return null;
  }
  const draft: Omit<ProviderConfig, 'apiKey'> = {
    presetId,
    baseUrl,
    modelId,
    supportsImages: supportsImages === true,
  };
  if (isFiniteNumber(contextWindow)) draft.contextWindow = contextWindow;
  if (isFiniteNumber(maxOutputTokens)) draft.maxOutputTokens = maxOutputTokens;
  return draft;
}

async function applySettings(
  settings: BackupSettingsPayload,
  strategy: RestoreStrategy,
): Promise<BackupCategoryResult> {
  const stored = await browser.storage.local.get([
    UI_SETTINGS_STORAGE_KEY,
    SEARCH_SETTINGS_STORAGE_KEY,
    CONFIG_STORAGE_KEY,
  ]);
  let written = 0;
  let skipped = 0;

  if (isRecord(settings.ui)) {
    if (strategy === 'replace' || stored[UI_SETTINGS_STORAGE_KEY] === undefined) {
      await saveUiSettings(normalizeUiSettings(settings.ui));
      written += 1;
    } else {
      skipped += 1;
    }
  } else if (settings.ui !== undefined) {
    skipped += 1;
  }

  if (isRecord(settings.search)) {
    if (strategy === 'replace' || stored[SEARCH_SETTINGS_STORAGE_KEY] === undefined) {
      await saveSearchSettings(normalizeSearchSettings(settings.search));
      written += 1;
    } else {
      skipped += 1;
    }
  } else if (settings.search !== undefined) {
    skipped += 1;
  }

  const draft = safeProviderDraft(settings.provider);
  if (draft) {
    if (strategy === 'replace') {
      const local = await loadConfig();
      await saveConfig({ ...draft, apiKey: local?.apiKey ?? '' });
      written += 1;
    } else if (stored[CONFIG_STORAGE_KEY] === undefined) {
      await saveConfig({ ...draft, apiKey: '' });
      written += 1;
    } else {
      skipped += 1;
    }
  } else if (settings.provider !== undefined) {
    skipped += 1;
  }

  return { written, skipped };
}

async function applyCredentials(
  credentials: BackupCredentialsPayload,
  strategy: RestoreStrategy,
): Promise<BackupCategoryResult> {
  const apiKey = typeof credentials.apiKey === 'string' ? credentials.apiKey : '';
  const headers = normalizeCustomHeaders(credentials.headers);
  if (!apiKey && !headers) return { written: 0, skipped: 0 };
  const config = await loadConfig();
  if (!config) return { written: 0, skipped: 1 };
  const next = { ...config };
  let changed = false;
  if (apiKey && !(strategy === 'merge' && config.apiKey.trim().length > 0)) {
    next.apiKey = apiKey;
    changed = true;
  }
  if (headers && !(strategy === 'merge' && config.headers?.length)) {
    next.headers = headers;
    changed = true;
  }
  if (!changed) return { written: 0, skipped: 1 };
  await saveConfig(next);
  return { written: 1, skipped: 0 };
}

export async function applyBackupRestore(
  prepared: PreparedBackupRestore,
): Promise<BackupRestoreResult> {
  const result: BackupRestoreResult = {};
  if (prepared.categories.has('sessions')) result.sessions = await applySessions(prepared);
  if (prepared.categories.has('library')) result.library = await applyLibrary(prepared);
  if (prepared.categories.has('memories')) result.memories = await applyMemories(prepared);
  if (prepared.categories.has('settings') && prepared.settings) {
    result.settings = await applySettings(prepared.settings, prepared.strategy);
  }
  if (prepared.categories.has('credentials') && prepared.credentials) {
    result.credentials = await applyCredentials(prepared.credentials, prepared.strategy);
  }
  return result;
}

/** 完整恢复（解析 + 应用）；供测试与不经过后台停会话的调用方使用。 */
export async function restoreBackupArchive(
  zipBytes: Uint8Array,
  plan: RestorePlan,
): Promise<BackupRestoreResult> {
  const prepared = await prepareBackupRestore(zipBytes, plan);
  return applyBackupRestore(prepared);
}

export { prepareBackupRestore };
