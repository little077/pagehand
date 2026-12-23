import type { BgToUi, UiToBg } from '@/lib/ipc/protocol';
import { readBackupManifest } from './archive';
import { base64ToBytes, bytesToBase64, concatBytes } from './binary';
import { createBackupArchive } from './collect';
import { backupFileName, defaultBackupName } from './payload';
import { applyBackupRestore, prepareBackupRestore } from './restore';
import {
  BackupError,
  type BackupRestoreResult,
  type RestorePlan,
  type WebDavConfig,
} from './types';
import {
  clearWebDavConfig,
  deleteWebDavSnapshot,
  downloadWebDavSnapshot,
  listWebDavSnapshots,
  loadWebDavConfig,
  pruneOwnSnapshots,
  saveWebDavConfig,
  testWebDavConnection,
  uploadWebDavSnapshot,
  WebDavError,
} from './webdav';

export interface BackupServiceDeps {
  emit: (message: BgToUi) => void;
  /** 恢复写入前调用：停掉当前这一轮并换到空会话，避免与后台写库冲突。 */
  beforeRestore: () => Promise<void>;
  /** 恢复写入后调用：重载模型配置 / 界面设置 / 会话列表并通知界面刷新。 */
  afterRestore: () => Promise<void>;
}

interface RestoreBuffer {
  plan: RestorePlan;
  totalBytes: number;
  chunks: Uint8Array[];
}

const EXPORT_CHUNK_BYTES = 512 * 1024;
const restoreBuffers = new Map<string, RestoreBuffer>();

export function isBackupRequest(message: UiToBg): boolean {
  return message.type.startsWith('backup_') || message.type.startsWith('webdav_');
}

function errorCode(error: unknown): string | undefined {
  if (error instanceof BackupError || error instanceof WebDavError) return error.code;
  return undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emitError(deps: BackupServiceDeps, requestId: string, error: unknown): void {
  const code = errorCode(error);
  deps.emit({
    type: 'backup_error',
    requestId,
    ...(code ? { code } : {}),
    message: errorMessage(error),
  });
}

async function requireWebDavConfig(): Promise<WebDavConfig> {
  const config = await loadWebDavConfig();
  if (!config) throw new WebDavError('notConfigured', 'WebDAV is not configured');
  return config;
}

async function runRestore(
  bytes: Uint8Array,
  plan: RestorePlan,
  deps: BackupServiceDeps,
): Promise<BackupRestoreResult> {
  const prepared = await prepareBackupRestore(bytes, plan);
  await deps.beforeRestore();
  const result = await applyBackupRestore(prepared);
  await deps.afterRestore();
  return result;
}

export async function handleBackupRequest(message: UiToBg, deps: BackupServiceDeps): Promise<void> {
  switch (message.type) {
    case 'backup_create_local': {
      const { requestId, options } = message;
      try {
        const { bytes, manifest } = await createBackupArchive(options);
        const name = backupFileName(new Date(manifest.createdAt));
        deps.emit({ type: 'backup_export_start', requestId, name, totalBytes: bytes.length });
        for (let offset = 0; offset < bytes.length; offset += EXPORT_CHUNK_BYTES) {
          deps.emit({
            type: 'backup_export_chunk',
            requestId,
            base64: bytesToBase64(bytes.subarray(offset, offset + EXPORT_CHUNK_BYTES)),
          });
        }
        deps.emit({ type: 'backup_export_done', requestId });
      } catch (error) {
        emitError(deps, requestId, error);
      }
      return;
    }
    case 'backup_restore_begin': {
      restoreBuffers.set(message.requestId, {
        plan: {
          strategy: message.strategy,
          categories: message.categories,
          ...(message.password ? { password: message.password } : {}),
        },
        totalBytes: message.totalBytes,
        chunks: [],
      });
      return;
    }
    case 'backup_restore_chunk': {
      const buffer = restoreBuffers.get(message.requestId);
      if (!buffer) return;
      try {
        buffer.chunks.push(base64ToBytes(message.base64));
      } catch (error) {
        restoreBuffers.delete(message.requestId);
        emitError(deps, message.requestId, error);
      }
      return;
    }
    case 'backup_restore_commit': {
      const buffer = restoreBuffers.get(message.requestId);
      restoreBuffers.delete(message.requestId);
      if (!buffer) {
        emitError(deps, message.requestId, new BackupError('corrupt', 'Missing restore data'));
        return;
      }
      let result: Awaited<ReturnType<typeof runRestore>>;
      try {
        const bytes = concatBytes(buffer.chunks);
        if (bytes.length !== buffer.totalBytes) {
          throw new BackupError('corrupt', 'Backup transfer is incomplete');
        }
        result = await runRestore(bytes, buffer.plan, deps);
      } catch (error) {
        emitError(deps, message.requestId, error);
        return;
      }
      deps.emit({ type: 'backup_restore_result', requestId: message.requestId, result });
      return;
    }
    case 'webdav_get_config': {
      try {
        deps.emit({
          type: 'webdav_config',
          requestId: message.requestId,
          config: await loadWebDavConfig(),
        });
      } catch (error) {
        emitError(deps, message.requestId, error);
      }
      return;
    }
    case 'webdav_test': {
      try {
        await testWebDavConnection(message.config);
        deps.emit({ type: 'webdav_test_result', requestId: message.requestId, ok: true });
      } catch (error) {
        const code = errorCode(error);
        deps.emit({
          type: 'webdav_test_result',
          requestId: message.requestId,
          ok: false,
          ...(code ? { code } : {}),
          message: errorMessage(error),
        });
      }
      return;
    }
    case 'webdav_save': {
      try {
        const config = await saveWebDavConfig(message.config);
        deps.emit({ type: 'webdav_saved', requestId: message.requestId, config });
      } catch (error) {
        emitError(deps, message.requestId, error);
      }
      return;
    }
    case 'webdav_remove': {
      try {
        await clearWebDavConfig();
        deps.emit({ type: 'webdav_removed', requestId: message.requestId });
      } catch (error) {
        emitError(deps, message.requestId, error);
      }
      return;
    }
    case 'webdav_list': {
      try {
        const config = await requireWebDavConfig();
        const snapshots = await listWebDavSnapshots(config);
        deps.emit({ type: 'webdav_snapshots', requestId: message.requestId, snapshots });
      } catch (error) {
        emitError(deps, message.requestId, error);
      }
      return;
    }
    case 'webdav_backup': {
      const { requestId, options } = message;
      try {
        const config = await requireWebDavConfig();
        const { bytes, manifest } = await createBackupArchive({
          ...options,
          name: options.name.trim() || defaultBackupName(new Date()),
        });
        const name = backupFileName(new Date(manifest.createdAt));
        await uploadWebDavSnapshot(config, name, bytes);
        const { removed, failed } = await pruneOwnSnapshots(config, config.keepSnapshots, name);
        deps.emit({
          type: 'webdav_backup_result',
          requestId,
          snapshotName: name,
          bytes: bytes.length,
          removed,
          cleanupFailed: failed,
        });
      } catch (error) {
        emitError(deps, requestId, error);
      }
      return;
    }
    case 'webdav_preview': {
      try {
        const config = await requireWebDavConfig();
        const bytes = await downloadWebDavSnapshot(config, message.name);
        const manifest = readBackupManifest(bytes);
        deps.emit({ type: 'webdav_manifest', requestId: message.requestId, manifest });
      } catch (error) {
        emitError(deps, message.requestId, error);
      }
      return;
    }
    case 'webdav_restore': {
      let result: Awaited<ReturnType<typeof runRestore>>;
      try {
        const config = await requireWebDavConfig();
        const bytes = await downloadWebDavSnapshot(config, message.name);
        result = await runRestore(
          bytes,
          {
            strategy: message.strategy,
            categories: message.categories,
            ...(message.password ? { password: message.password } : {}),
          },
          deps,
        );
      } catch (error) {
        emitError(deps, message.requestId, error);
        return;
      }
      deps.emit({ type: 'backup_restore_result', requestId: message.requestId, result });
      return;
    }
    case 'webdav_delete': {
      try {
        const config = await requireWebDavConfig();
        await deleteWebDavSnapshot(config, message.name);
        deps.emit({ type: 'webdav_deleted', requestId: message.requestId });
      } catch (error) {
        emitError(deps, message.requestId, error);
      }
      return;
    }
    default:
      return;
  }
}
