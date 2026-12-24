import type { FlowRun } from '@/lib/flow/types';
import type { ProviderHeader } from '@/lib/ipc/protocol';
import type { MemoryRecord } from '@/lib/memory/types';
import type { StoredArtifact } from '@/lib/sessions/artifacts';
import type { VfsBlob, VfsEntry } from '@/lib/vfs/types';
import { base64ToBytes, bytesToBase64 } from './binary';

export const SESSION_PAYLOAD_DIR = 'sessions';
export const LIBRARY_PAYLOAD_FILE = 'library.json';
export const MEMORIES_PAYLOAD_FILE = 'memories.json';
export const CONFIG_PAYLOAD_FILE = 'config.json';
export const CREDENTIALS_PAYLOAD_FILE = 'credentials.json';
export const ATTACHMENTS_PAYLOAD_DIR = 'attachments';
export const BLOBS_PAYLOAD_DIR = 'blobs';

export function sessionPayloadKey(id: string): string {
  return `${SESSION_PAYLOAD_DIR}/${id}.json`;
}

export function sessionIdFromPayloadKey(key: string): string | null {
  const prefix = `${SESSION_PAYLOAD_DIR}/`;
  if (!key.startsWith(prefix) || !key.endsWith('.json')) return null;
  const id = key.slice(prefix.length, -'.json'.length);
  return safeSessionId(id) ? id : null;
}

export function attachmentPayloadKey(id: string): string {
  return `${ATTACHMENTS_PAYLOAD_DIR}/${id}`;
}

export function blobPayloadKey(id: string): string {
  return `${BLOBS_PAYLOAD_DIR}/${id}`;
}

const SAFE_ID = /^[a-zA-Z0-9_-]+$/;

export function safeSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && SAFE_ID.test(value);
}

export function safeAttachmentId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && SAFE_ID.test(value);
}

export function safeBlobId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && SAFE_ID.test(value);
}

export function pathUnder(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`);
}

export interface BackupAttachmentMeta {
  id: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

export interface BackupBlobMeta {
  id: string;
  encoding: 'text' | 'binary';
  createdAt: number;
}

export interface BackupVfsTombstone {
  path: string;
  deletedAt: number;
}

export interface SessionBackupPayload {
  /** 会话库原始记录（dehydrated 形态，图片在 attachments 里）。 */
  record: Record<string, unknown>;
  attachments: BackupAttachmentMeta[];
  artifacts: StoredArtifact[];
  flows: FlowRun[];
  vfsEntries: VfsEntry[];
  vfsBlobs: BackupBlobMeta[];
  vfsTombstones: BackupVfsTombstone[];
}

export interface LibraryBackupPayload {
  entries: VfsEntry[];
  blobs: BackupBlobMeta[];
}

export interface BackupSettingsPayload {
  ui?: unknown;
  search?: unknown;
  /** ProviderConfig 去掉 apiKey 和自定义请求头后的字段。 */
  provider?: Record<string, unknown>;
}

export interface BackupCredentialsPayload {
  apiKey?: string;
  headers?: ProviderHeader[];
}

export interface BackupMemoryFile {
  memories: MemoryRecord[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeVfsBlob(blob: VfsBlob): { meta: BackupBlobMeta; bytes: Uint8Array } | null {
  if (typeof blob.text === 'string') {
    return {
      meta: { id: blob.id, encoding: 'text', createdAt: blob.createdAt },
      bytes: encoder.encode(blob.text),
    };
  }
  if (typeof blob.data === 'string') {
    try {
      return {
        meta: { id: blob.id, encoding: 'binary', createdAt: blob.createdAt },
        bytes: base64ToBytes(blob.data),
      };
    } catch {
      return null;
    }
  }
  return null;
}

export function decodeVfsBlob(meta: BackupBlobMeta, bytes: Uint8Array): VfsBlob {
  if (meta.encoding === 'text') {
    return {
      id: meta.id,
      text: decoder.decode(bytes),
      bytes: bytes.byteLength,
      createdAt: meta.createdAt,
    };
  }
  return {
    id: meta.id,
    data: bytesToBase64(bytes),
    bytes: bytes.byteLength,
    createdAt: meta.createdAt,
  };
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

/** 备份文件名里的时间戳（本机时区）：YYYY-MM-DD-HHmmss。 */
export function backupFileTimestamp(at: Date = new Date()): string {
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}-` +
    `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  );
}

export function backupFileName(at: Date = new Date()): string {
  return `pagehand-backup-${backupFileTimestamp(at)}.zip`;
}

const OWN_SNAPSHOT_NAME = /^pagehand-backup-\d{4}-\d{2}-\d{2}-\d{6}\.zip$/;

/** 自动清理只认本功能生成的快照命名，不碰目录里其他 zip。 */
export function isOwnSnapshotName(name: string): boolean {
  return OWN_SNAPSHOT_NAME.test(name);
}

export function defaultBackupName(at: Date = new Date()): string {
  return `Pagehand 备份 ${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
