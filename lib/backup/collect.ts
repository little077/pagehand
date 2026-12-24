import { browser } from 'wxt/browser';
import { normalizeCustomHeaders } from '@/lib/config/custom-headers';
import { SEARCH_SETTINGS_STORAGE_KEY } from '@/lib/config/search';
import { CONFIG_STORAGE_KEY } from '@/lib/config/storage';
import { UI_SETTINGS_STORAGE_KEY } from '@/lib/config/ui-settings';
import type { FlowRun } from '@/lib/flow/types';
import { listMemories } from '@/lib/memory/store';
import type { StoredArtifact } from '@/lib/sessions/artifacts';
import { isSessionRecord } from '@/lib/sessions/record';
import { idbRequest, openSessionDb, VFS_TOMBSTONE_STORE } from '@/lib/sessions/store';
import { DELIVERABLE_DIR, LIBRARY_SCOPE, WORK_DIR } from '@/lib/vfs/paths';
import type { VfsBlob, VfsEntry } from '@/lib/vfs/types';
import { packBackupArchive } from './archive';
import { base64ToBytes } from './binary';
import {
  attachmentPayloadKey,
  type BackupAttachmentMeta,
  type BackupBlobMeta,
  type BackupCredentialsPayload,
  type BackupSettingsPayload,
  type BackupVfsTombstone,
  blobPayloadKey,
  CONFIG_PAYLOAD_FILE,
  CREDENTIALS_PAYLOAD_FILE,
  defaultBackupName,
  encodeVfsBlob,
  LIBRARY_PAYLOAD_FILE,
  MEMORIES_PAYLOAD_FILE,
  pathUnder,
  type SessionBackupPayload,
  safeAttachmentId,
  safeBlobId,
  safeSessionId,
  sessionPayloadKey,
} from './payload';
import {
  BACKUP_APP_ID,
  BACKUP_FORMAT_VERSION,
  type BackupManifest,
  type BackupOptions,
} from './types';

const SESSION_STORE = 'sessions';
const ATTACHMENT_STORE = 'attachments';
const LINK_STORE = 'sessionAttachments';
const ARTIFACT_STORE = 'artifacts';
const FLOW_STORE = 'flows';
const VFS_STORE = 'vfs';
const VFS_BLOB_STORE = 'vfsBlobs';
const LIBRARY_ROOTS = ['skills', 'profile'] as const;

interface StoredAttachmentRow {
  id: string;
  mimeType: string;
  size: number;
  createdAt: number;
  data: string;
}

interface AttachmentLinkRow {
  sessionId: string;
  attachmentId: string;
}

interface VfsTombstoneRow {
  sessionId: string;
  path: string;
  deletedAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function isVfsEntryLike(value: unknown): value is VfsEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.key === 'string' &&
    typeof value.sessionId === 'string' &&
    typeof value.path === 'string' &&
    typeof value.mime === 'string' &&
    typeof value.bytes === 'number' &&
    (value.kind === 'text' || value.kind === 'binary' || value.kind === 'dir') &&
    typeof value.contentId === 'string' &&
    typeof value.createdAt === 'number' &&
    typeof value.updatedAt === 'number'
  );
}

function isStoredAttachmentRow(value: unknown): value is StoredAttachmentRow {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.mimeType === 'string' &&
    typeof value.size === 'number' &&
    typeof value.createdAt === 'number' &&
    typeof value.data === 'string'
  );
}

function isStoredArtifactRow(value: unknown): value is StoredArtifact {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.sessionId === 'string' &&
    typeof value.kind === 'string' &&
    typeof value.text === 'string' &&
    typeof value.chars === 'number' &&
    typeof value.tokens === 'number' &&
    typeof value.createdAt === 'number'
  );
}

function isFlowRunLike(value: unknown): value is FlowRun {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.sessionId === 'string' &&
    typeof value.updatedAt === 'number' &&
    Array.isArray(value.stages) &&
    Array.isArray(value.events)
  );
}

function isVfsBlobRow(value: unknown): value is VfsBlob {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.bytes === 'number' &&
    typeof value.createdAt === 'number' &&
    (typeof value.text === 'string' || typeof value.data === 'string')
  );
}

async function readStore(db: IDBDatabase, name: string): Promise<unknown[]> {
  const tx = db.transaction(name, 'readonly');
  return idbRequest<unknown[]>(tx.objectStore(name).getAll());
}

function manifestVersion(): string {
  try {
    return browser.runtime.getManifest().version;
  } catch {
    return '0.0.0';
  }
}

function groupBySession<T extends { sessionId: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.sessionId) ?? [];
    list.push(row);
    map.set(row.sessionId, list);
  }
  return map;
}

export interface CreatedBackup {
  bytes: Uint8Array;
  manifest: BackupManifest;
}

/** 按选项收集本地数据并打成一个 zip 备份包（可选口令加密）。 */
export async function createBackupArchive(options: BackupOptions): Promise<CreatedBackup> {
  const selected = new Set(options.categories);
  if (selected.size === 0) throw new Error('至少选择一项备份内容。');
  const wantSessions = selected.has('sessions');
  const wantLibrary = selected.has('library');
  const wantMemories = selected.has('memories');
  const wantSettings = selected.has('settings');
  const wantCredentials = selected.has('credentials');
  const includeFiles = wantSessions && options.includeFiles;
  const includeCache = wantSessions && options.includeCache;

  const db = await openSessionDb();
  const files: Record<string, Uint8Array> = {};
  const encoder = new TextEncoder();
  const jsonBytes = (value: unknown): Uint8Array => encoder.encode(JSON.stringify(value));

  const blobCache = new Map<string, VfsBlob | null>();
  async function getBlob(id: string): Promise<VfsBlob | null> {
    if (!safeBlobId(id)) return null;
    const cached = blobCache.get(id);
    if (cached !== undefined) return cached;
    const value = await idbRequest<unknown>(
      db.transaction(VFS_BLOB_STORE, 'readonly').objectStore(VFS_BLOB_STORE).get(id),
    );
    const blob = isVfsBlobRow(value) ? value : null;
    blobCache.set(id, blob);
    return blob;
  }

  const attachmentCache = new Map<string, StoredAttachmentRow | null>();
  async function getAttachment(id: string): Promise<StoredAttachmentRow | null> {
    if (!safeAttachmentId(id)) return null;
    const cached = attachmentCache.get(id);
    if (cached !== undefined) return cached;
    const value = await idbRequest<unknown>(
      db.transaction(ATTACHMENT_STORE, 'readonly').objectStore(ATTACHMENT_STORE).get(id),
    );
    const row = isStoredAttachmentRow(value) ? value : null;
    attachmentCache.set(id, row);
    return row;
  }

  // 会话
  let sessionCount = 0;
  if (wantSessions) {
    const sessionRows = (await readStore(db, SESSION_STORE)).filter(isSessionRecord);
    const linksBySession = groupBySession(
      (await readStore(db, LINK_STORE))
        .filter(isRecord)
        .map((row) => ({
          sessionId: typeof row.sessionId === 'string' ? row.sessionId : '',
          attachmentId: typeof row.attachmentId === 'string' ? row.attachmentId : '',
        }))
        .filter((row: AttachmentLinkRow) => row.sessionId && row.attachmentId),
    );
    const artifactsBySession = groupBySession(
      (await readStore(db, ARTIFACT_STORE)).filter(isStoredArtifactRow),
    );
    const flowsBySession = groupBySession((await readStore(db, FLOW_STORE)).filter(isFlowRunLike));
    const vfsBySession = groupBySession((await readStore(db, VFS_STORE)).filter(isVfsEntryLike));
    const tombstonesBySession = groupBySession(
      (await readStore(db, VFS_TOMBSTONE_STORE))
        .filter(isRecord)
        .map((row) => ({
          sessionId: typeof row.sessionId === 'string' ? row.sessionId : '',
          path: typeof row.path === 'string' ? row.path : '',
          deletedAt: typeof row.deletedAt === 'number' ? row.deletedAt : 0,
        }))
        .filter((row: VfsTombstoneRow) => row.sessionId && row.path),
    );

    const prefixes: string[] = [];
    if (includeFiles) prefixes.push(DELIVERABLE_DIR);
    if (includeCache) prefixes.push(WORK_DIR);

    const sortedSessions = [...sessionRows].sort((a, b) => a.createdAt - b.createdAt);
    for (const record of sortedSessions) {
      if (!safeSessionId(record.id)) continue;

      const attachments: BackupAttachmentMeta[] = [];
      const seenAttachments = new Set<string>();
      for (const link of linksBySession.get(record.id) ?? []) {
        if (seenAttachments.has(link.attachmentId)) continue;
        const attachment = await getAttachment(link.attachmentId);
        if (!attachment) continue;
        try {
          files[attachmentPayloadKey(attachment.id)] ??= base64ToBytes(attachment.data);
        } catch {
          continue;
        }
        seenAttachments.add(attachment.id);
        attachments.push({
          id: attachment.id,
          mimeType: attachment.mimeType,
          size: attachment.size,
          createdAt: attachment.createdAt,
        });
      }

      const artifacts = artifactsBySession.get(record.id) ?? [];
      const flows = flowsBySession.get(record.id) ?? [];

      const vfsEntries: VfsEntry[] = [];
      const blobMetas = new Map<string, BackupBlobMeta>();
      for (const entry of vfsBySession.get(record.id) ?? []) {
        if (!prefixes.some((prefix) => pathUnder(entry.path, prefix))) continue;
        if (entry.kind !== 'dir') {
          const blob = await getBlob(entry.contentId);
          if (!blob) continue;
          const encoded = encodeVfsBlob(blob);
          if (!encoded) continue;
          files[blobPayloadKey(blob.id)] ??= encoded.bytes;
          blobMetas.set(blob.id, encoded.meta);
        }
        vfsEntries.push(entry);
      }
      vfsEntries.sort((a, b) => a.path.localeCompare(b.path));

      const vfsTombstones: BackupVfsTombstone[] = (tombstonesBySession.get(record.id) ?? [])
        .filter((row) => prefixes.some((prefix) => pathUnder(row.path, prefix)))
        .map((row) => ({ path: row.path, deletedAt: row.deletedAt }));

      const clean: Record<string, unknown> = { ...record };
      delete clean.debugTrace;

      const payload: SessionBackupPayload = {
        record: clean,
        attachments,
        artifacts,
        flows,
        vfsEntries,
        vfsBlobs: [...blobMetas.values()],
        vfsTombstones,
      };
      files[sessionPayloadKey(record.id)] = jsonBytes(payload);
      sessionCount += 1;
    }
  }

  // 技能与档案（库作用域）
  let libraryCount = 0;
  if (wantLibrary) {
    const entries: VfsEntry[] = [];
    const blobMetas = new Map<string, BackupBlobMeta>();
    const libraryEntries = (await readStore(db, VFS_STORE))
      .filter(isVfsEntryLike)
      .filter((entry) => entry.sessionId === LIBRARY_SCOPE)
      .filter((entry) => LIBRARY_ROOTS.some((root) => pathUnder(entry.path, root)))
      .sort((a, b) => a.path.localeCompare(b.path));
    for (const entry of libraryEntries) {
      if (entry.kind === 'dir') {
        entries.push(entry);
        continue;
      }
      const blob = await getBlob(entry.contentId);
      if (!blob) continue;
      const encoded = encodeVfsBlob(blob);
      if (!encoded) continue;
      files[blobPayloadKey(blob.id)] ??= encoded.bytes;
      blobMetas.set(blob.id, encoded.meta);
      entries.push(entry);
      libraryCount += 1;
    }
    files[LIBRARY_PAYLOAD_FILE] = jsonBytes({ entries, blobs: [...blobMetas.values()] });
  }

  // 跨会话记忆
  let memoryCount = 0;
  if (wantMemories) {
    const memories = await listMemories();
    memoryCount = memories.length;
    files[MEMORIES_PAYLOAD_FILE] = jsonBytes({ memories });
  }

  // 设置 + 密钥
  let settingsCount = 0;
  let credentialCount = 0;
  if (wantSettings || wantCredentials) {
    const stored = await browser.storage.local.get([
      UI_SETTINGS_STORAGE_KEY,
      SEARCH_SETTINGS_STORAGE_KEY,
      CONFIG_STORAGE_KEY,
    ]);
    const settings: BackupSettingsPayload = {};
    if (stored[UI_SETTINGS_STORAGE_KEY] !== undefined) {
      settings.ui = stored[UI_SETTINGS_STORAGE_KEY];
    }
    if (stored[SEARCH_SETTINGS_STORAGE_KEY] !== undefined) {
      settings.search = stored[SEARCH_SETTINGS_STORAGE_KEY];
    }

    let apiKey: string | undefined;
    const rawProvider = stored[CONFIG_STORAGE_KEY];
    let customHeaders = normalizeCustomHeaders(undefined);
    if (isRecord(rawProvider)) {
      const { apiKey: key, headers: rawHeaders, ...safe } = rawProvider;
      settings.provider = safe;
      if (typeof key === 'string' && key.trim().length > 0) apiKey = key;
      customHeaders = normalizeCustomHeaders(rawHeaders);
    }

    if (wantSettings) {
      settingsCount =
        Number(settings.ui !== undefined) +
        Number(settings.search !== undefined) +
        Number(settings.provider !== undefined);
      files[CONFIG_PAYLOAD_FILE] = jsonBytes(settings);
    }
    if (wantCredentials) {
      const credentials: BackupCredentialsPayload = {
        ...(apiKey ? { apiKey } : {}),
        ...(customHeaders ? { headers: customHeaders } : {}),
      };
      credentialCount = Number(Boolean(apiKey)) + Number(Boolean(customHeaders));
      files[CREDENTIALS_PAYLOAD_FILE] = jsonBytes(credentials);
    }
  }

  const now = Date.now();
  const name = options.name.trim().slice(0, 80) || defaultBackupName(new Date(now));
  const description =
    typeof options.description === 'string' ? options.description.trim().slice(0, 500) : '';
  const manifest: BackupManifest = {
    formatVersion: BACKUP_FORMAT_VERSION,
    app: BACKUP_APP_ID,
    appVersion: manifestVersion(),
    createdAt: now,
    name,
    description,
    encrypted: false,
    categories: {
      sessions: {
        included: wantSessions,
        count: sessionCount,
        files: includeFiles,
        cache: includeCache,
      },
      library: { included: wantLibrary, count: libraryCount },
      memories: { included: wantMemories, count: memoryCount },
      settings: { included: wantSettings, count: settingsCount },
      credentials: { included: wantCredentials, count: credentialCount },
    },
  };

  const password =
    typeof options.password === 'string' && options.password ? options.password : undefined;
  return packBackupArchive({ manifest, files }, password);
}
