import { browser } from 'wxt/browser';
import { bytesToBase64 } from './binary';
import { isOwnSnapshotName } from './payload';
import {
  DEFAULT_KEEP_SNAPSHOTS,
  DEFAULT_WEBDAV_DIRECTORY,
  KEEP_SNAPSHOTS_MAX,
  KEEP_SNAPSHOTS_MIN,
  type WebDavConfig,
  type WebDavSnapshot,
} from './types';

export { DEFAULT_KEEP_SNAPSHOTS, DEFAULT_WEBDAV_DIRECTORY } from './types';

export const WEBDAV_CONFIG_KEY = 'pagehand.webdav.v1';

const META_TIMEOUT_MS = 15_000;
const TRANSFER_TIMEOUT_MS = 120_000;

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<d:propfind xmlns:d="DAV:"><d:prop>' +
  '<d:resourcetype/><d:getcontentlength/><d:getlastmodified/>' +
  '</d:prop></d:propfind>';

export type WebDavErrorCode =
  | 'network'
  | 'timeout'
  | 'unauthorized'
  | 'notFound'
  | 'conflict'
  | 'invalid'
  | 'unexpected'
  | 'notConfigured';

export class WebDavError extends Error {
  readonly code: WebDavErrorCode;
  readonly status?: number;

  constructor(code: WebDavErrorCode, message?: string, status?: number) {
    super(message ?? code);
    this.name = 'WebDavError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function clampKeep(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_KEEP_SNAPSHOTS;
  return Math.min(KEEP_SNAPSHOTS_MAX, Math.max(KEEP_SNAPSHOTS_MIN, Math.floor(parsed)));
}

export function normalizeWebDavConfig(input: unknown): WebDavConfig {
  const record = isRecord(input) ? input : {};
  const directory = typeof record.directory === 'string' ? record.directory.trim() : '';
  return {
    url: typeof record.url === 'string' ? record.url.trim() : '',
    username: typeof record.username === 'string' ? record.username.trim() : '',
    password: typeof record.password === 'string' ? record.password : '',
    directory: directory || DEFAULT_WEBDAV_DIRECTORY,
    keepSnapshots: clampKeep(record.keepSnapshots),
  };
}

function normalizeDirectory(directory: string): string[] {
  const trimmed = directory.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed) return [];
  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (
      !segment ||
      segment === '.' ||
      segment === '..' ||
      segment.includes('\\') ||
      // biome-ignore lint/suspicious/noControlCharactersInRegex: 目录段不允许控制字符
      /[\u0000-\u001f\u007f]/.test(segment)
    ) {
      throw new WebDavError('invalid', `Unsafe WebDAV directory: ${directory}`);
    }
  }
  return segments;
}

/** 校验并返回规范化后的配置；不合规抛 WebDavError('invalid')。 */
export function validateWebDavConfig(config: WebDavConfig): {
  baseUrl: string;
  directorySegments: string[];
  directory: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(config.url);
  } catch {
    throw new WebDavError('invalid', 'Invalid WebDAV server URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new WebDavError('invalid', 'WebDAV server URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new WebDavError('invalid', 'WebDAV URL must not contain credentials');
  }
  if (parsed.search || parsed.hash) {
    throw new WebDavError('invalid', 'WebDAV URL must not contain query or hash');
  }
  const baseUrl = config.url.trim().replace(/\/+$/g, '');
  const directorySegments = normalizeDirectory(config.directory);
  return {
    baseUrl,
    directorySegments,
    directory: directorySegments.join('/'),
  };
}

export async function loadWebDavConfig(): Promise<WebDavConfig | null> {
  const stored = await browser.storage.local.get(WEBDAV_CONFIG_KEY);
  const raw = stored[WEBDAV_CONFIG_KEY];
  if (raw === undefined) return null;
  const config = normalizeWebDavConfig(raw);
  try {
    validateWebDavConfig(config);
  } catch {
    return null;
  }
  return config;
}

export async function saveWebDavConfig(input: WebDavConfig): Promise<WebDavConfig> {
  const config = normalizeWebDavConfig(input);
  validateWebDavConfig(config);
  await browser.storage.local.set({ [WEBDAV_CONFIG_KEY]: config });
  return config;
}

export async function clearWebDavConfig(): Promise<void> {
  await browser.storage.local.remove(WEBDAV_CONFIG_KEY);
}

function directoryUrl(config: WebDavConfig): string {
  const { baseUrl, directory } = validateWebDavConfig(config);
  return directory ? `${baseUrl}/${directory}/` : `${baseUrl}/`;
}

export function assertSafeSnapshotName(name: string): void {
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    name.includes('/') ||
    name.includes('\\') ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 快照名不允许控制字符
    /[\u0000-\u001f\u007f]/.test(name) ||
    !name.toLowerCase().endsWith('.zip')
  ) {
    throw new WebDavError('invalid', `Invalid snapshot name: ${name}`);
  }
}

function snapshotUrl(config: WebDavConfig, name: string): string {
  assertSafeSnapshotName(name);
  const { baseUrl, directory } = validateWebDavConfig(config);
  const prefix = directory ? `${baseUrl}/${directory}` : baseUrl;
  return `${prefix}/${encodeURIComponent(name)}`;
}

function basicAuth(config: WebDavConfig): string {
  return bytesToBase64(new TextEncoder().encode(`${config.username}:${config.password}`));
}

function statusError(status: number, method: string): WebDavError {
  if (status === 401 || status === 403) {
    return new WebDavError('unauthorized', `WebDAV ${method} failed with HTTP ${status}`, status);
  }
  if (status === 404) {
    return new WebDavError('notFound', `WebDAV ${method} failed with HTTP 404`, status);
  }
  if (status === 409) {
    return new WebDavError('conflict', `WebDAV ${method} failed with HTTP 409`, status);
  }
  return new WebDavError('unexpected', `WebDAV ${method} failed with HTTP ${status}`, status);
}

interface WebDavRequestInit {
  method: string;
  url: string;
  config: WebDavConfig;
  headers?: Record<string, string>;
  body?: BodyInit;
  allowStatuses?: number[];
  timeoutMs?: number;
}

async function webdavRequest(init: WebDavRequestInit): Promise<Response> {
  const timeoutMs = init.timeoutMs ?? META_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(init.url, {
        method: init.method,
        headers: {
          Authorization: `Basic ${basicAuth(init.config)}`,
          ...(init.headers ?? {}),
        },
        body: init.body,
        signal: controller.signal,
        cache: 'no-store',
      });
    } catch {
      if (controller.signal.aborted) {
        throw new WebDavError('timeout', `WebDAV ${init.method} timed out`);
      }
      throw new WebDavError('network', `WebDAV ${init.method} failed to reach server`);
    }
    if (response.ok || (init.allowStatuses ?? []).includes(response.status)) return response;
    throw statusError(response.status, init.method);
  } finally {
    clearTimeout(timer);
  }
}

export async function testWebDavConnection(config: WebDavConfig): Promise<void> {
  validateWebDavConfig(config);
  await webdavRequest({
    method: 'PROPFIND',
    url: directoryUrl(config),
    config,
    headers: { Depth: '0' },
    allowStatuses: [207, 404],
  });
}

async function ensureDirectory(config: WebDavConfig): Promise<void> {
  const { baseUrl, directorySegments } = validateWebDavConfig(config);
  let current = baseUrl;
  for (const segment of directorySegments) {
    const next = `${current}/${encodeURIComponent(segment)}`;
    const probe = await webdavRequest({
      method: 'PROPFIND',
      url: `${next}/`,
      config,
      headers: { Depth: '0' },
      allowStatuses: [207, 404],
    });
    if (probe.status === 404) {
      await webdavRequest({ method: 'MKCOL', url: next, config });
    }
    current = next;
  }
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function firstTagText(block: string, tag: string): string | undefined {
  const pattern = new RegExp(
    `<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tag}>`,
    'i',
  );
  const match = pattern.exec(block);
  return match ? decodeXmlEntities((match[1] ?? '').trim()) : undefined;
}

function lastPathSegment(href: string): string {
  const withoutQuery = href.split('?')[0]?.replace(/\/+$/g, '') ?? '';
  const last = withoutQuery.split('/').pop() ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** 解析 PROPFIND Depth: 1 的 XML，只返回目录下的 .zip 快照，按修改时间倒序。 */
export function parseSnapshotList(xml: string): WebDavSnapshot[] {
  const blocks = xml.match(/<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/gi) ?? [];
  const snapshots: WebDavSnapshot[] = [];
  for (const block of blocks) {
    const resourceType = firstTagText(block, 'resourcetype') ?? '';
    if (/<(?:[\w-]+:)?collection\b/i.test(resourceType)) continue;
    const href = firstTagText(block, 'href');
    if (!href) continue;
    const name = lastPathSegment(href);
    if (!name?.toLowerCase().endsWith('.zip')) continue;
    try {
      assertSafeSnapshotName(name);
    } catch {
      continue;
    }
    const lengthText = firstTagText(block, 'getcontentlength');
    const size = lengthText !== undefined ? Number(lengthText) : undefined;
    const modifiedText = firstTagText(block, 'getlastmodified');
    const parsed = modifiedText ? Date.parse(modifiedText) : Number.NaN;
    snapshots.push({
      name,
      ...(size !== undefined && Number.isFinite(size) ? { size } : {}),
      ...(Number.isFinite(parsed) ? { lastModified: parsed } : {}),
    });
  }
  snapshots.sort((left, right) => {
    const timeDelta = (right.lastModified ?? 0) - (left.lastModified ?? 0);
    if (timeDelta !== 0) return timeDelta;
    return right.name.localeCompare(left.name);
  });
  return snapshots;
}

export async function listWebDavSnapshots(config: WebDavConfig): Promise<WebDavSnapshot[]> {
  validateWebDavConfig(config);
  const response = await webdavRequest({
    method: 'PROPFIND',
    url: directoryUrl(config),
    config,
    headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
    body: PROPFIND_BODY,
    allowStatuses: [207, 404],
  });
  if (response.status === 404) return [];
  return parseSnapshotList(await response.text());
}

export async function uploadWebDavSnapshot(
  config: WebDavConfig,
  name: string,
  bytes: Uint8Array,
): Promise<void> {
  assertSafeSnapshotName(name);
  validateWebDavConfig(config);
  await ensureDirectory(config);
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  await webdavRequest({
    method: 'PUT',
    url: snapshotUrl(config, name),
    config,
    headers: { 'Content-Type': 'application/zip' },
    body: new Blob([buffer], { type: 'application/zip' }),
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
}

export async function downloadWebDavSnapshot(
  config: WebDavConfig,
  name: string,
): Promise<Uint8Array> {
  assertSafeSnapshotName(name);
  validateWebDavConfig(config);
  const response = await webdavRequest({
    method: 'GET',
    url: snapshotUrl(config, name),
    config,
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
  let buffer: ArrayBuffer;
  try {
    buffer = await response.arrayBuffer();
  } catch {
    throw new WebDavError('network', 'WebDAV download interrupted');
  }
  return new Uint8Array(buffer);
}

export async function deleteWebDavSnapshot(config: WebDavConfig, name: string): Promise<void> {
  assertSafeSnapshotName(name);
  validateWebDavConfig(config);
  await webdavRequest({
    method: 'DELETE',
    url: snapshotUrl(config, name),
    config,
    allowStatuses: [404],
  });
}

/**
 * 清理旧快照：只保留最近 keep 份由 Pagehand 生成的快照（protect 为本次上传的文件，永远保留），
 * 目录里其他文件一律不碰。单个删除失败不会中断，返回失败个数。
 */
export async function pruneOwnSnapshots(
  config: WebDavConfig,
  keep: number,
  protect: string,
): Promise<{ removed: number; failed: number }> {
  const snapshots = await listWebDavSnapshots(config);
  const own = [...new Set(snapshots.map((snapshot) => snapshot.name))]
    .filter((name) => isOwnSnapshotName(name) && name !== protect)
    .sort()
    .reverse();
  const keepOthers = Math.max(0, clampKeep(keep) - 1);
  const victims = own.slice(keepOthers);
  let removed = 0;
  let failed = 0;
  for (const name of victims) {
    try {
      await deleteWebDavSnapshot(config, name);
      removed += 1;
    } catch {
      failed += 1;
    }
  }
  return { removed, failed };
}
