import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { assertEncryptionMeta, decryptPayload, encryptPayload } from './crypto';
import {
  BACKUP_APP_ID,
  type BackupCategoriesSummary,
  type BackupCategorySummary,
  BackupError,
  type BackupManifest,
  type BackupSessionsSummary,
} from './types';

const MANIFEST_NAME = 'manifest.json';
const PAYLOAD_ENC_NAME = 'payload.enc';
const PAYLOAD_PREFIX = 'payload/';

export interface BackupBundle {
  manifest: BackupManifest;
  /** payload 文件：key 是不带 payload/ 前缀的相对路径，如 sessions/{id}.json。 */
  files: Record<string, Uint8Array>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function isSafeRelPath(path: string): boolean {
  if (!path || path.startsWith('/') || path.includes('\\')) return false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 路径不允许控制字符是安全约束
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function isJunkPath(path: string): boolean {
  return (
    path === '.DS_Store' ||
    path.endsWith('/.DS_Store') ||
    path === 'Thumbs.db' ||
    path.endsWith('/Thumbs.db') ||
    path.startsWith('__MACOSX/')
  );
}

function parseCategorySummary(raw: unknown, label: string): BackupCategorySummary {
  if (!isRecord(raw)) {
    throw new BackupError('invalidArchive', `manifest.categories.${label} is missing`);
  }
  if (typeof raw.included !== 'boolean') {
    throw new BackupError('invalidArchive', `manifest.categories.${label}.included is invalid`);
  }
  const count = raw.count ?? 0;
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
    throw new BackupError('invalidArchive', `manifest.categories.${label}.count is invalid`);
  }
  return { included: raw.included, count: Math.floor(count) };
}

function parseSessionsSummary(raw: unknown): BackupSessionsSummary {
  const base = parseCategorySummary(raw, 'sessions');
  const record = raw as Record<string, unknown>;
  return {
    ...base,
    files: record.files === true,
    cache: record.cache === true,
  };
}

function parseManifest(raw: Uint8Array): BackupManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(raw));
  } catch {
    throw new BackupError('invalidArchive', 'manifest.json is not valid JSON');
  }
  if (!isRecord(parsed)) {
    throw new BackupError('invalidArchive', 'manifest.json must be an object');
  }
  if (parsed.app !== BACKUP_APP_ID) {
    throw new BackupError('invalidArchive', 'Backup was not created by Pagehand');
  }
  if (
    typeof parsed.formatVersion !== 'number' ||
    !Number.isSafeInteger(parsed.formatVersion) ||
    parsed.formatVersion < 1
  ) {
    throw new BackupError('invalidArchive', 'Invalid backup format version');
  }
  if (typeof parsed.appVersion !== 'string') {
    throw new BackupError('invalidArchive', 'Invalid backup app version');
  }
  if (typeof parsed.createdAt !== 'number' || !Number.isFinite(parsed.createdAt)) {
    throw new BackupError('invalidArchive', 'Invalid backup creation time');
  }
  if (typeof parsed.name !== 'string' || typeof parsed.description !== 'string') {
    throw new BackupError('invalidArchive', 'Invalid backup name or description');
  }
  if (typeof parsed.encrypted !== 'boolean') {
    throw new BackupError('invalidArchive', 'Invalid backup encryption flag');
  }
  if (!isRecord(parsed.categories)) {
    throw new BackupError('invalidArchive', 'manifest.categories is missing');
  }
  const categories = parsed.categories;
  const summaries: BackupCategoriesSummary = {
    sessions: parseSessionsSummary(categories.sessions),
    library: parseCategorySummary(categories.library, 'library'),
    memories: parseCategorySummary(categories.memories, 'memories'),
    settings: parseCategorySummary(categories.settings, 'settings'),
    credentials: parseCategorySummary(categories.credentials, 'credentials'),
  };
  let encryption: BackupManifest['encryption'];
  if (parsed.encrypted) {
    assertEncryptionMeta(parsed.encryption);
    encryption = parsed.encryption;
  }
  return {
    formatVersion: parsed.formatVersion,
    app: BACKUP_APP_ID,
    appVersion: parsed.appVersion,
    createdAt: parsed.createdAt,
    name: parsed.name,
    description: parsed.description,
    encrypted: parsed.encrypted,
    ...(encryption ? { encryption } : {}),
    categories: summaries,
  };
}

function openOuter(zipBytes: Uint8Array): {
  entries: Record<string, Uint8Array>;
  manifest: BackupManifest;
} {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zipBytes);
  } catch {
    throw new BackupError('invalidArchive', 'Not a valid zip archive');
  }
  const manifestRaw = entries[MANIFEST_NAME];
  if (!manifestRaw) {
    throw new BackupError('invalidArchive', 'Backup is missing manifest.json');
  }
  const manifest = parseManifest(manifestRaw);
  for (const path of Object.keys(entries)) {
    if (path.endsWith('/') || isJunkPath(path) || path === MANIFEST_NAME) continue;
    if (manifest.encrypted) {
      if (path !== PAYLOAD_ENC_NAME) {
        throw new BackupError('invalidArchive', `Unexpected file in encrypted backup: ${path}`);
      }
    } else if (!path.startsWith(PAYLOAD_PREFIX)) {
      throw new BackupError('invalidArchive', `Unexpected file outside payload/: ${path}`);
    }
  }
  return { entries, manifest };
}

function collectPayloadFiles(
  entries: Record<string, Uint8Array>,
  requirePayloadPrefix: boolean,
): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  for (const [path, bytes] of Object.entries(entries)) {
    if (path.endsWith('/') || isJunkPath(path)) continue;
    if (!path.startsWith(PAYLOAD_PREFIX)) {
      if (requirePayloadPrefix) {
        throw new BackupError(
          'invalidArchive',
          `Unexpected file inside encrypted payload: ${path}`,
        );
      }
      continue;
    }
    const rel = path.slice(PAYLOAD_PREFIX.length);
    if (!isSafeRelPath(rel)) {
      throw new BackupError('unsafePath', `Unsafe path in backup: ${path}`);
    }
    files[rel] = bytes;
  }
  return files;
}

/** 只读外层 zip 的 manifest.json；不需要口令，用来在恢复前预览包内容。 */
export function readBackupManifest(zipBytes: Uint8Array): BackupManifest {
  return openOuter(zipBytes).manifest;
}

export async function packBackupArchive(
  bundle: BackupBundle,
  password?: string,
): Promise<{ bytes: Uint8Array; manifest: BackupManifest }> {
  const payloadEntries: Record<string, Uint8Array> = {};
  for (const [rel, bytes] of Object.entries(bundle.files)) {
    if (!isSafeRelPath(rel)) {
      throw new BackupError('unsafePath', `Unsafe payload path: ${rel}`);
    }
    payloadEntries[PAYLOAD_PREFIX + rel] = bytes;
  }

  if (password && password.length > 0) {
    const innerZip = zipSync(payloadEntries, { level: 6 });
    const { ciphertext, meta } = await encryptPayload(innerZip, password);
    const manifest: BackupManifest = { ...bundle.manifest, encrypted: true, encryption: meta };
    const bytes = zipSync(
      {
        [MANIFEST_NAME]: strToU8(JSON.stringify(manifest, null, 2)),
        [PAYLOAD_ENC_NAME]: ciphertext,
      },
      { level: 6 },
    );
    return { bytes, manifest };
  }

  const manifest: BackupManifest = { ...bundle.manifest, encrypted: false };
  delete manifest.encryption;
  const bytes = zipSync(
    {
      ...payloadEntries,
      [MANIFEST_NAME]: strToU8(JSON.stringify(manifest, null, 2)),
    },
    { level: 6 },
  );
  return { bytes, manifest };
}

export async function unpackBackupArchive(
  zipBytes: Uint8Array,
  password?: string,
): Promise<BackupBundle> {
  const { entries, manifest } = openOuter(zipBytes);

  if (!manifest.encrypted) {
    return { manifest, files: collectPayloadFiles(entries, false) };
  }

  if (!password) {
    throw new BackupError('passwordRequired', 'This backup is encrypted');
  }
  const ciphertext = entries[PAYLOAD_ENC_NAME];
  if (!ciphertext) {
    throw new BackupError('invalidArchive', 'Encrypted backup is missing payload.enc');
  }
  if (!manifest.encryption) {
    throw new BackupError('invalidArchive', 'Encrypted backup is missing encryption metadata');
  }
  const innerZip = await decryptPayload(ciphertext, password, manifest.encryption);
  let innerEntries: Record<string, Uint8Array>;
  try {
    innerEntries = unzipSync(innerZip);
  } catch {
    throw new BackupError('invalidArchive', 'Decrypted payload is not a valid zip');
  }
  return { manifest, files: collectPayloadFiles(innerEntries, true) };
}
