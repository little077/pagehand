import { idbDone, idbRequest, openSessionDb, VFS_TOMBSTONE_STORE } from '@/lib/sessions/store';
import { isUnderPath, LIBRARY_SCOPE, normalizeVfsPath, vfsKey } from './paths';
import {
  toFileInfo,
  VFS_DIR_MIME,
  type VfsBlob,
  type VfsEntry,
  VfsError,
  type VfsFileInfo,
  type VfsSource,
} from './types';

const VFS_STORE = 'vfs';
const VFS_BLOB_STORE = 'vfsBlobs';

/** 改名最多保留多少条旧路径别名；再多就没意义了，键也只会无限增长。 */
const ALIAS_LIMIT = 10;

interface VfsTombstone {
  key: string;
  sessionId: string;
  path: string;
  deletedAt: number;
}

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
  /** 条件更新工具文档。previous 为 null 时仅允许新建。 */
  update?: { previous: string | null; state: unknown };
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
    (entry.kind === 'text' || entry.kind === 'binary' || entry.kind === 'dir') &&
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

export async function readToolDocument(sessionId: string, path: string) {
  const entry = await getEntry(sessionId, normalizeVfsPath(path));
  if (!entry) return null;
  if (entry.kind !== 'text' || entry.source !== 'tool' || !entry.toolState) {
    throw new Error('同名文件已存在或被手动编辑，已保留原文。请核对路径或另选文件名。');
  }
  return { contentId: entry.contentId, state: entry.toolState };
}

async function commit(input: {
  update?: PutTextFileInput['update'];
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

  const tx = db.transaction([VFS_STORE, VFS_BLOB_STORE, VFS_TOMBSTONE_STORE], 'readwrite');
  const files = tx.objectStore(VFS_STORE);
  const existing = await idbRequest<unknown>(files.get(key));
  // 在写入的同一事务内复核版本，避免并发续写覆盖其他批次或用户刚编辑的文件。
  if (input.update) {
    const expected = input.update.previous;
    if (
      expected === null
        ? existing !== undefined
        : !isVfsEntry(existing) || !existing.toolState || existing.contentId !== expected
    ) {
      throw new Error('文件已变化，未覆盖。请核对当前进度后重新提交本批。');
    }
  }
  const now = Date.now();
  const aliases = isVfsEntry(existing) ? existing.previousPaths : undefined;
  const entry: VfsEntry = {
    key,
    sessionId: input.sessionId,
    path,
    mime: input.mime,
    bytes: input.bytes,
    kind: input.kind,
    contentId: input.contentId,
    source: input.source,
    ...(input.update ? { toolState: input.update.state } : {}),
    createdAt: isVfsEntry(existing) ? existing.createdAt : now,
    updatedAt: now,
    ...(aliases?.length ? { previousPaths: aliases } : {}),
  };

  tx.objectStore(VFS_BLOB_STORE).put(input.blob);
  tx.objectStore(VFS_STORE).put(entry);
  // 同一个路径重新写出来了，之前的「已删除」记号就作废。
  tx.objectStore(VFS_TOMBSTONE_STORE).delete(key);
  if (input.update && isVfsEntry(existing) && existing.contentId !== input.contentId) {
    const refs = files.index('contentId').count(existing.contentId);
    refs.onsuccess = () => {
      if (!refs.result) tx.objectStore(VFS_BLOB_STORE).delete(existing.contentId);
    };
  }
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
    update: input.update,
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
  if (entry.kind === 'dir') {
    throw new VfsError(`${entry.path} 是目录，不是文件。用 list_files 看里面有什么。`, 'not_text');
  }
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
  if (entry.kind === 'dir') {
    throw new VfsError(
      `${entry.path} 是目录，没有字节内容。用 list_files 看里面有什么。`,
      'not_text',
    );
  }
  if (entry.kind !== 'binary') {
    throw new VfsError(`${entry.path} 是文本文件，请按文本读取。`, 'not_text');
  }
  const blob = await getBlob(entry.contentId);
  if (!blob || typeof blob.data !== 'string') {
    throw new VfsError(`${entry.path} 的内容已丢失，请重新下载。`, 'io');
  }
  return { info: toFileInfo(entry), data: blob.data };
}

/**
 * 目录默认不出现在列表里：现有调用方（抽屉、清理工作文件、给模型的未找到提示）
 * 要的都是「能打开的文件」，把 0 字节的目录混进去只会制造空行。
 * 需要看结构的调用方（list_files、move_file 的冲突检查）显式打开。
 */
export async function listFiles(
  sessionId: string,
  options: { path?: string; limit?: number; includeDirs?: boolean } = {},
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

  const entries = await readSessionEntries(sessionId);
  return entries
    .filter((entry) => options.includeDirs === true || entry.kind !== 'dir')
    .filter((entry) => isUnderPath(entry.path, prefix))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
    .map(toFileInfo);
}

async function readSessionEntries(sessionId: string): Promise<VfsEntry[]> {
  const db = await openSessionDb();
  const values = await idbRequest<unknown[]>(
    db
      .transaction(VFS_STORE, 'readonly')
      .objectStore(VFS_STORE)
      .index('sessionId')
      .getAll(sessionId),
  );
  return values.filter(isVfsEntry);
}

export interface MakeDirResult {
  info: VfsFileInfo;
  /** 这次真正新建的目录，从浅到深；为空表示本来就有。 */
  created: string[];
}

/**
 * `mkdir -p` 语义：缺哪层补哪层。
 * 先读后写分两个事务——写事务中间再 await 别的请求会让它提前提交，
 * 一旦中途失败就留下半个目录树。
 */
export async function makeDir(sessionId: string, path: string): Promise<MakeDirResult> {
  const normalized = normalizeVfsPath(path);
  const entries = await readSessionEntries(sessionId);
  const existing = new Map(entries.map((entry) => [entry.path, entry]));

  const segments = normalized.split('/');
  const created: string[] = [];
  for (let index = 1; index <= segments.length; index += 1) {
    const current = segments.slice(0, index).join('/');
    const entry = existing.get(current);
    if (entry) {
      if (entry.kind !== 'dir') {
        throw new VfsError(`${current} 已经是一个文件，不能当目录用。`, 'conflict');
      }
      continue;
    }
    created.push(current);
  }

  const now = Date.now();
  if (created.length > 0) {
    const db = await openSessionDb();
    const tx = db.transaction(VFS_STORE, 'readwrite');
    const store = tx.objectStore(VFS_STORE);
    for (const dirPath of created) {
      const entry: VfsEntry = {
        key: vfsKey(sessionId, dirPath),
        sessionId,
        path: dirPath,
        mime: VFS_DIR_MIME,
        bytes: 0,
        kind: 'dir',
        contentId: '',
        source: 'model',
        createdAt: now,
        updatedAt: now,
      };
      store.put(entry);
    }
    await idbDone(tx);
  }

  const target = existing.get(normalized);
  const info: VfsFileInfo = target
    ? toFileInfo(target)
    : {
        path: normalized,
        mime: VFS_DIR_MIME,
        bytes: 0,
        kind: 'dir',
        source: 'model',
        createdAt: now,
        updatedAt: now,
      };
  return { info, created };
}

export interface MovePathResult {
  kind: 'text' | 'binary' | 'dir';
  from: string;
  to: string;
  /** 被移动的文件数（不含目录本身）。 */
  files: number;
  /** 被移动的目录数（含 from 本身，如果它是目录）。 */
  dirs: number;
  /** 目标路径上顺带补建的上级目录数。 */
  createdDirs: number;
}

/** `from` 的每一层祖先，由深到浅；用于判断「移动会不会把目录塞进自己里面」。 */
function ancestorsOf(path: string): string[] {
  const segments = path.split('/');
  return segments.slice(0, -1).map((_, index) => segments.slice(0, index + 1).join('/'));
}

/**
 * 把一个文件或整棵目录树搬到新路径。`to` 必须不存在——是否「移入已有目录」
 * 由调用方决定，store 只认精确路径，避免两处各自解释 mv 语义。
 */
export async function movePath(
  sessionId: string,
  from: string,
  to: string,
): Promise<MovePathResult> {
  const source = normalizeVfsPath(from);
  const target = normalizeVfsPath(to);
  if (source === target) {
    throw new VfsError(`from 和 to 是同一个路径（${source}）。`, 'conflict');
  }

  const entries = await readSessionEntries(sessionId);
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const root = byPath.get(source);
  if (!root) {
    throw new VfsError(`没有 ${source}。`, 'not_found');
  }
  if (root.kind === 'dir' && ancestorsOf(target).includes(source)) {
    throw new VfsError(`不能把 ${source} 移动到它自己里面（${target}）。`, 'conflict');
  }

  const moving = entries.filter(
    (entry) => entry.path === source || isUnderPath(entry.path, source),
  );
  const plan: { entry: VfsEntry; path: string }[] = [];
  for (const entry of moving) {
    const nextPath = entry.path === source ? target : `${target}${entry.path.slice(source.length)}`;
    const occupied = byPath.get(nextPath);
    if (occupied) {
      throw new VfsError(
        `目标 ${nextPath} 已经有${occupied.kind === 'dir' ? '目录' : '文件'}。`,
        'conflict',
      );
    }
    plan.push({ entry, path: nextPath });
  }

  // 搬到新前缀时把缺的上级目录补上：VFS 允许「文件存在但父目录没有条目」，
  // 不补的话 list_files 看不到这层结构，用户会以为路径写错了。
  const missingDirs = ancestorsOf(target).filter((dir) => !byPath.has(dir));

  const now = Date.now();
  const db = await openSessionDb();
  const tx = db.transaction([VFS_STORE, VFS_TOMBSTONE_STORE], 'readwrite');
  const store = tx.objectStore(VFS_STORE);
  const tombstones = tx.objectStore(VFS_TOMBSTONE_STORE);
  for (const dirPath of missingDirs) {
    store.put({
      key: vfsKey(sessionId, dirPath),
      sessionId,
      path: dirPath,
      mime: VFS_DIR_MIME,
      bytes: 0,
      kind: 'dir',
      contentId: '',
      source: 'model',
      createdAt: now,
      updatedAt: now,
    } satisfies VfsEntry);
  }
  for (const { entry, path } of plan) {
    // 把旧路径记成别名：回答里改名前的链接还能打开这个文件。
    // 目录只搬子树，别名留给文件本身。
    const aliases =
      entry.kind === 'dir'
        ? entry.previousPaths
        : [...new Set([...(entry.previousPaths ?? []), entry.path])].slice(-ALIAS_LIMIT);
    store.delete(entry.key);
    store.put({
      ...entry,
      key: vfsKey(sessionId, path),
      path,
      updatedAt: now,
      ...(aliases?.length ? { previousPaths: aliases } : {}),
    } satisfies VfsEntry);
    tombstones.delete(vfsKey(sessionId, path));
  }
  await idbDone(tx);

  return {
    kind: root.kind,
    from: source,
    to: target,
    files: plan.filter((item) => item.entry.kind !== 'dir').length,
    dirs: plan.filter((item) => item.entry.kind === 'dir').length,
    createdDirs: missingDirs.length,
  };
}

export interface VfsSessionFiles {
  sessionId: string;
  /** 该会话的文件，按更新时间倒序。 */
  files: VfsFileInfo[];
}

/**
 * 所有会话的文件，按会话分组：组内按更新时间倒序，组间按最新文件时间倒序。
 * 这里的量级是「用户手上有多少产物」，一次读全表比逐会话查几十次更省事务。
 * 库作用域（技能）不在这里出现——它不是任何一次会话的产物。
 */
export async function listAllFiles(): Promise<VfsSessionFiles[]> {
  const db = await openSessionDb();
  const values = await idbRequest<unknown[]>(
    db.transaction(VFS_STORE, 'readonly').objectStore(VFS_STORE).getAll(),
  );
  const groups = new Map<string, VfsFileInfo[]>();
  for (const value of values) {
    if (!isVfsEntry(value) || value.kind === 'dir') continue;
    if (value.sessionId === LIBRARY_SCOPE) continue;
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

/**
 * 删一个条目。目录必须是空的：非空时抛 `not_empty` 并把还剩几项带回去，
 * 让调用方能提示「先删里面的、或用 move_file 整棵搬走」，而不是静默级联删掉用户的成果。
 */
export async function removeFile(sessionId: string, path: string): Promise<boolean> {
  const normalized = normalizeVfsPath(path);
  const entry = await getEntry(sessionId, normalized);
  if (!entry) return false;

  if (entry.kind === 'dir') {
    const entries = await readSessionEntries(sessionId);
    const children = entries.filter(
      (item) => item.path !== normalized && isUnderPath(item.path, normalized),
    );
    if (children.length > 0) {
      const files = children.filter((item) => item.kind !== 'dir').length;
      const dirs = children.length - files;
      throw new VfsError(
        `${normalized} 下还有 ${children.length} 项（${files} 个文件、${dirs} 个目录），不能直接删。先删里面的内容，或用 move_file 整棵搬走。`,
        'not_empty',
      );
    }
  }

  const db = await openSessionDb();
  const tx = db.transaction([VFS_STORE, VFS_TOMBSTONE_STORE], 'readwrite');
  tx.objectStore(VFS_STORE).delete(entry.key);
  if (entry.kind !== 'dir') {
    tx.objectStore(VFS_TOMBSTONE_STORE).put({
      key: entry.key,
      sessionId,
      path: normalized,
      deletedAt: Date.now(),
    } satisfies VfsTombstone);
  }
  await idbDone(tx);

  if (entry.contentId) await dropBlobIfUnused(db, entry.contentId);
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

  const tombstoneKeys = await idbRequest<IDBValidKey[]>(
    db
      .transaction(VFS_TOMBSTONE_STORE, 'readonly')
      .objectStore(VFS_TOMBSTONE_STORE)
      .index('sessionId')
      .getAllKeys(sessionId),
  );
  if (tombstoneKeys.length > 0) {
    const tx = db.transaction(VFS_TOMBSTONE_STORE, 'readwrite');
    const store = tx.objectStore(VFS_TOMBSTONE_STORE);
    for (const key of tombstoneKeys) store.delete(key);
    await idbDone(tx);
  }

  if (entries.length === 0) return;

  const tx = db.transaction(VFS_STORE, 'readwrite');
  for (const entry of entries) tx.objectStore(VFS_STORE).delete(entry.key);
  await idbDone(tx);

  const contentIds = new Set(entries.map((entry) => entry.contentId));
  for (const contentId of contentIds) await dropBlobIfUnused(db, contentId);
}

function isTombstone(value: unknown): value is VfsTombstone {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.key === 'string' &&
    typeof record.sessionId === 'string' &&
    typeof record.path === 'string' &&
    typeof record.deletedAt === 'number'
  );
}

/** 该会话里删过、之后没有再写回来的路径；回答里的旧链接据此显示成「已删除」。 */
export async function listDeletedPaths(sessionId: string): Promise<string[]> {
  if (!sessionId) return [];
  const db = await openSessionDb();
  const values = await idbRequest<unknown[]>(
    db
      .transaction(VFS_TOMBSTONE_STORE, 'readonly')
      .objectStore(VFS_TOMBSTONE_STORE)
      .index('sessionId')
      .getAll(sessionId),
  );
  return values.filter(isTombstone).map((item) => item.path);
}

export interface VfsPathStatus {
  /** 现在真正的路径：改过名时是改名后的。 */
  path: string;
  deleted: boolean;
}

/**
 * 把历史文本里提到的路径解析到当前文件：
 * 1. 现在就叫这个名字 → 直接命中；
 * 2. 是某个文件改名前的旧路径（别名）→ 返回它的新路径；
 * 3. 删过且没再写回来 → `deleted: true`，调用方据此渲染成「已删除」；
 * 4. 都不是 → null。
 */
export async function resolvePathStatus(
  sessionId: string,
  rawPath: string,
): Promise<VfsPathStatus | null> {
  let normalized: string;
  try {
    normalized = normalizeVfsPath(rawPath);
  } catch {
    return null;
  }

  const entry = await getEntry(sessionId, normalized);
  if (entry) return { path: entry.path, deleted: false };

  const entries = await readSessionEntries(sessionId);
  const renamed = entries.find((item) => item.previousPaths?.includes(normalized));
  if (renamed) return { path: renamed.path, deleted: false };

  const db = await openSessionDb();
  const tombstone = await idbRequest<unknown>(
    db
      .transaction(VFS_TOMBSTONE_STORE, 'readonly')
      .objectStore(VFS_TOMBSTONE_STORE)
      .get(vfsKey(sessionId, normalized)),
  );
  return isTombstone(tombstone) ? { path: normalized, deleted: true } : null;
}

/**
 * fork 时把整个会话的文件复制到新分支。
 *
 * 带上工作材料（`cache/`）而不只是交付物：回答里引用的页面正文、截图都在那边，
 * 只复制 `files/` 会让新分支的旧链接变成死链。
 * 内容按 hash 去重（blob 键是内容 id），复制只多几条路径记录，不重复占空间。
 */
export async function copySessionFiles(
  fromSessionId: string,
  toSessionId: string,
): Promise<number> {
  if (!fromSessionId || !toSessionId || fromSessionId === toSessionId) return 0;
  const entries = (await readSessionEntries(fromSessionId)).filter((entry) => entry.kind !== 'dir');

  let copied = 0;
  for (const entry of entries) {
    if (entry.kind === 'text') {
      const read = await readTextFile(fromSessionId, entry.path);
      if (!read) continue;
      await putTextFile({
        sessionId: toSessionId,
        path: entry.path,
        text: read.text,
        ...(entry.toolState ? { update: { previous: null, state: entry.toolState } } : {}),
        mime: entry.mime,
        source: entry.source,
      });
      copied += 1;
      continue;
    }
    const binary = await readBinaryFile(fromSessionId, entry.path);
    if (!binary) continue;
    await putBinaryFile({
      sessionId: toSessionId,
      path: entry.path,
      data: binary.data,
      mime: entry.mime,
      source: entry.source,
    });
    copied += 1;
  }
  return copied;
}
