import { idbDone, idbRequest, openSessionDb } from '@/lib/sessions/store';
import { isUnderPath, normalizeVfsPath, vfsKey } from './paths';
import {
  toFileInfo,
  type VfsBlob,
  type VfsEntry,
  VfsError,
  type VfsFileInfo,
  type VfsSource,
} from './types';

const VFS_STORE = 'vfs';
const VFS_BLOB_STORE = 'vfsBlobs';

/** 单个文本文件上限；超出要求调用方先拆分，不要靠静默截断。 */
export const VFS_MAX_TEXT_CHARS = 1_000_000;
/** 单个二进制文件上限；fetch_url 也受这条约束。 */
export const VFS_MAX_BINARY_BYTES = 25 * 1024 * 1024;
export const VFS_READ_LIMIT_MAX = 4_000;
const LIST_LIMIT_DEFAULT = 50;
const LIST_LIMIT_MAX = 200;

export interface PutTextFileInput {
  sessionId: string;
  path: string;
  text: string;
  mime?: string;
  source?: VfsSource;
}

export interface PutBinaryFileInput {
  sessionId: string;
  path: string;
  /** base64 */
  data: string;
  mime: string;
  source?: VfsSource;
}

function isVfsEntry(value: unknown): value is VfsEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.key === 'string' &&
    typeof entry.sessionId === 'string' &&
    typeof entry.path === 'string' &&
    typeof entry.mime === 'string' &&
    typeof entry.bytes === 'number' &&
    (entry.kind === 'text' || entry.kind === 'binary') &&
    typeof entry.contentId === 'string' &&
    typeof entry.createdAt === 'number' &&
    typeof entry.updatedAt === 'number'
  );
}

function fallbackHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv${(hash >>> 0).toString(16).padStart(8, '0')}${input.length.toString(16)}`;
}

async function hashString(input: string): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return fallbackHash(input);
  }
}

function textBytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function base64Bytes(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((data.length * 3) / 4) - padding);
}

async function getEntry(sessionId: string, path: string): Promise<VfsEntry | null> {
  const db = await openSessionDb();
  const key = vfsKey(sessionId, path);
  const value = await idbRequest<unknown>(
    db.transaction(VFS_STORE, 'readonly').objectStore(VFS_STORE).get(key),
  );
  return isVfsEntry(value) ? value : null;
}

async function getBlob(contentId: string): Promise<VfsBlob | null> {
  const db = await openSessionDb();
  const value = await idbRequest<unknown>(
    db.transaction(VFS_BLOB_STORE, 'readonly').objectStore(VFS_BLOB_STORE).get(contentId),
  );
  if (!value || typeof value !== 'object') return null;
  const blob = value as VfsBlob;
  return typeof blob.id === 'string' ? blob : null;
}

async function commit(input: {
  sessionId: string;
  path: string;
  mime: string;
  kind: 'text' | 'binary';
  bytes: number;
  contentId: string;
  source: VfsSource;
  blob: VfsBlob;
}): Promise<VfsFileInfo> {
  const path = normalizeVfsPath(input.path);
  const key = vfsKey(input.sessionId, path);
  const db = await openSessionDb();

  const existing = await idbRequest<unknown>(
    db.transaction(VFS_STORE, 'readonly').objectStore(VFS_STORE).get(key),
  );
  const now = Date.now();
  const entry: VfsEntry = {
    key,
    sessionId: input.sessionId,
    path,
    mime: input.mime,
    bytes: input.bytes,
    kind: input.kind,
    contentId: input.contentId,
    source: input.source,
    createdAt: isVfsEntry(existing) ? existing.createdAt : now,
    updatedAt: now,
  };

  const tx = db.transaction([VFS_STORE, VFS_BLOB_STORE], 'readwrite');
  tx.objectStore(VFS_BLOB_STORE).put(input.blob);
  tx.objectStore(VFS_STORE).put(entry);
  await idbDone(tx);
  return toFileInfo(entry);
}

export async function putTextFile(input: PutTextFileInput): Promise<VfsFileInfo> {
  if (input.text.length > VFS_MAX_TEXT_CHARS) {
    throw new VfsError(
      `文本 ${input.text.length} 字，超过单文件上限 ${VFS_MAX_TEXT_CHARS} 字，请拆分后再写。`,
      'too_large',
    );
  }
  const bytes = textBytes(input.text);
  const contentId = await hashString(`t:${input.text}`);
  return commit({
    sessionId: input.sessionId,
    path: input.path,
    mime: input.mime ?? 'text/plain',
    kind: 'text',
    bytes,
    contentId,
    source: input.source ?? 'model',
    blob: {
      id: contentId,
      text: input.text,
      bytes,
      createdAt: Date.now(),
    },
  });
}

export async function putBinaryFile(input: PutBinaryFileInput): Promise<VfsFileInfo> {
  const bytes = base64Bytes(input.data);
  if (bytes > VFS_MAX_BINARY_BYTES) {
    throw new VfsError(
      `文件 ${bytes} 字节，超过单文件上限 ${VFS_MAX_BINARY_BYTES} 字节。`,
      'too_large',
    );
  }
  const contentId = await hashString(`b:${input.data}`);
  return commit({
    sessionId: input.sessionId,
    path: input.path,
    mime: input.mime,
    kind: 'binary',
    bytes,
    contentId,
    source: input.source ?? 'fetch',
    blob: {
      id: contentId,
      data: input.data,
      bytes,
      createdAt: Date.now(),
    },
  });
}

export async function statFile(sessionId: string, path: string): Promise<VfsFileInfo | null> {
  let normalized: string;
  try {
    normalized = normalizeVfsPath(path);
  } catch {
    return null;
  }
  const entry = await getEntry(sessionId, normalized);
  return entry ? toFileInfo(entry) : null;
}

export async function fileExists(sessionId: string, path: string): Promise<boolean> {
  return (await statFile(sessionId, path)) !== null;
}

export async function readTextFile(
  sessionId: string,
  path: string,
): Promise<{ info: VfsFileInfo; text: string } | null> {
  const normalized = normalizeVfsPath(path);
  const entry = await getEntry(sessionId, normalized);
  if (!entry) return null;
  if (entry.kind !== 'text') {
    throw new VfsError(`${entry.path} 是二进制文件（${entry.mime}），不能按文本读取。`, 'not_text');
  }
  const blob = await getBlob(entry.contentId);
  if (!blob || typeof blob.text !== 'string') {
    throw new VfsError(`${entry.path} 的内容已丢失，请重新生成。`, 'io');
  }
  return { info: toFileInfo(entry), text: blob.text };
}

export async function readTextRange(
  sessionId: string,
  path: string,
  offset: number,
  limit: number,
): Promise<{ info: VfsFileInfo; text: string; offset: number; hasMore: boolean } | null> {
  const file = await readTextFile(sessionId, path);
  if (!file) return null;
  const start = Math.min(Math.max(0, Math.floor(offset) || 0), file.text.length);
  const size = Math.min(Math.max(1, Math.floor(limit) || 1), VFS_READ_LIMIT_MAX);
  const end = Math.min(file.text.length, start + size);
  return {
    info: file.info,
    text: file.text.slice(start, end),
    offset: start,
    hasMore: end < file.text.length,
  };
}

export async function searchTextFile(
  sessionId: string,
  path: string,
  query: string,
  limit = 20,
): Promise<{ info: VfsFileInfo; matches: { line: number; text: string }[] } | null> {
  const file = await readTextFile(sessionId, path);
  if (!file) return null;
  const needle = query.trim();
  if (!needle) return { info: file.info, matches: [] };

  const max = Math.min(Math.max(1, Math.floor(limit)), 50);
  const matches: { line: number; text: string }[] = [];
  const lines = file.text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!line.includes(needle)) continue;
    matches.push({ line: index + 1, text: line.slice(0, 400) });
    if (matches.length >= max) break;
  }
  return { info: file.info, matches };
}

export async function readBinaryFile(
  sessionId: string,
  path: string,
): Promise<{ info: VfsFileInfo; data: string } | null> {
  const normalized = normalizeVfsPath(path);
  const entry = await getEntry(sessionId, normalized);
  if (!entry) return null;
  if (entry.kind !== 'binary') {
    throw new VfsError(`${entry.path} 是文本文件，请按文本读取。`, 'not_text');
  }
  const blob = await getBlob(entry.contentId);
  if (!blob || typeof blob.data !== 'string') {
    throw new VfsError(`${entry.path} 的内容已丢失，请重新下载。`, 'io');
  }
  return { info: toFileInfo(entry), data: blob.data };
}

export async function listFiles(
  sessionId: string,
  options: { path?: string; limit?: number } = {},
): Promise<VfsFileInfo[]> {
  if (!sessionId) return [];
  let prefix = '';
  if (options.path) {
    try {
      prefix = normalizeVfsPath(options.path);
    } catch {
      return [];
    }
  }
  const limit = Math.min(
    Math.max(1, Math.floor(options.limit ?? LIST_LIMIT_DEFAULT)),
    LIST_LIMIT_MAX,
  );

  const db = await openSessionDb();
  const values = await idbRequest<unknown[]>(
    db
      .transaction(VFS_STORE, 'readonly')
      .objectStore(VFS_STORE)
      .index('sessionId')
      .getAll(sessionId),
  );
  return values
    .filter(isVfsEntry)
    .filter((entry) => isUnderPath(entry.path, prefix))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
    .map(toFileInfo);
}

export interface VfsSessionFiles {
  sessionId: string;
  /** 该会话的文件，按更新时间倒序。 */
  files: VfsFileInfo[];
}

/**
 * 所有会话的文件，按会话分组：组内按更新时间倒序，组间按最新文件时间倒序。
 * 这里的量级是「用户手上有多少产物」，一次读全表比逐会话查几十次更省事务。
 */
export async function listAllFiles(): Promise<VfsSessionFiles[]> {
  const db = await openSessionDb();
  const values = await idbRequest<unknown[]>(
    db.transaction(VFS_STORE, 'readonly').objectStore(VFS_STORE).getAll(),
  );
  const groups = new Map<string, VfsFileInfo[]>();
  for (const value of values) {
    if (!isVfsEntry(value)) continue;
    const files = groups.get(value.sessionId) ?? [];
    files.push(toFileInfo(value));
    groups.set(value.sessionId, files);
  }
  return [...groups.entries()]
    .map(([sessionId, files]) => ({
      sessionId,
      files: files.sort((a, b) => b.updatedAt - a.updatedAt),
    }))
    .sort((a, b) => (b.files[0]?.updatedAt ?? 0) - (a.files[0]?.updatedAt ?? 0));
}

async function dropBlobIfUnused(db: IDBDatabase, contentId: string): Promise<void> {
  const refs = await idbRequest<number>(
    db
      .transaction(VFS_STORE, 'readonly')
      .objectStore(VFS_STORE)
      .index('contentId')
      .count(contentId),
  );
  if (refs > 0) return;
  const tx = db.transaction(VFS_BLOB_STORE, 'readwrite');
  tx.objectStore(VFS_BLOB_STORE).delete(contentId);
  await idbDone(tx);
}

export async function removeFile(sessionId: string, path: string): Promise<boolean> {
  const normalized = normalizeVfsPath(path);
  const entry = await getEntry(sessionId, normalized);
  if (!entry) return false;

  const db = await openSessionDb();
  const tx = db.transaction(VFS_STORE, 'readwrite');
  tx.objectStore(VFS_STORE).delete(entry.key);
  await idbDone(tx);

  await dropBlobIfUnused(db, entry.contentId);
  return true;
}

export async function removeSessionFiles(sessionId: string): Promise<void> {
  const db = await openSessionDb();
  const values = await idbRequest<unknown[]>(
    db
      .transaction(VFS_STORE, 'readonly')
      .objectStore(VFS_STORE)
      .index('sessionId')
      .getAll(sessionId),
  );
  const entries = values.filter(isVfsEntry);
  if (entries.length === 0) return;

  const tx = db.transaction(VFS_STORE, 'readwrite');
  for (const entry of entries) tx.objectStore(VFS_STORE).delete(entry.key);
  await idbDone(tx);

  const contentIds = new Set(entries.map((entry) => entry.contentId));
  for (const contentId of contentIds) await dropBlobIfUnused(db, contentId);
}
