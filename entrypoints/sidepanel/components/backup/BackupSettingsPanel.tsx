import { Cloud, DatabaseBackup, Download, RefreshCw, RotateCcw, Trash, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { FileInput } from '@/components/ui/file-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { readBackupManifest } from '@/lib/backup/archive';
import { base64ToBytes, bytesToBase64, concatBytes } from '@/lib/backup/binary';
import { backupFileName } from '@/lib/backup/payload';
import {
  BackupError,
  type BackupManifest,
  type BackupOptions,
  DEFAULT_KEEP_SNAPSHOTS,
  DEFAULT_WEBDAV_DIRECTORY,
  KEEP_SNAPSHOTS_MAX,
  KEEP_SNAPSHOTS_MIN,
  type WebDavConfig,
  type WebDavSnapshot,
} from '@/lib/backup/types';
import { downloadBytes } from '@/lib/export/download';
import type { UiToBg } from '@/lib/ipc/protocol';
import { cn } from '@/lib/utils';
import { subscribeBackupMessages } from '../../lib/backup-bridge';
import { t, useI18n } from '../../lib/i18n';
import { SettingsPanel } from '../SettingsLayout';
import { CreateBackupDialog } from './CreateBackupDialog';
import { describeBackupError, formatRestoreResult } from './labels';
import { RestoreBackupDialog, type RestoreConfirmInput } from './RestoreBackupDialog';

interface BackupSettingsPanelProps {
  post: (message: UiToBg) => boolean;
}

interface FormState {
  url: string;
  username: string;
  password: string;
  directory: string;
  keep: string;
}

const EMPTY_FORM: FormState = {
  url: '',
  username: '',
  password: '',
  directory: DEFAULT_WEBDAV_DIRECTORY,
  keep: String(DEFAULT_KEEP_SNAPSHOTS),
};

function formFromConfig(config: WebDavConfig): FormState {
  return {
    url: config.url,
    username: config.username,
    password: config.password,
    directory: config.directory,
    keep: String(config.keepSnapshots),
  };
}

function clampKeepDraft(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_KEEP_SNAPSHOTS;
  return Math.min(KEEP_SNAPSHOTS_MAX, Math.max(KEEP_SNAPSHOTS_MIN, parsed));
}

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatSnapshotMeta(snapshot: WebDavSnapshot): string {
  const parts: string[] = [];
  if (snapshot.lastModified) parts.push(new Date(snapshot.lastModified).toLocaleString());
  const size = formatBytes(snapshot.size);
  if (size) parts.push(size);
  return parts.join(' · ') || '—';
}

type BackupOutgoing = Extract<UiToBg, { requestId: string }>;

type Pending =
  | { kind: 'config' }
  | { kind: 'test' }
  | { kind: 'save' }
  | { kind: 'remove' }
  | { kind: 'list' }
  | { kind: 'preview'; snapshotName: string }
  | { kind: 'delete'; snapshotName: string }
  | { kind: 'webdavBackup' }
  | { kind: 'webdavRestore' }
  | { kind: 'localRestore' }
  | { kind: 'export'; name: string; chunks: Uint8Array[] };

interface PendingRestore {
  manifest: BackupManifest;
  source: 'local' | 'webdav';
  name?: string;
  bytes?: Uint8Array;
}

const RESTORE_UPLOAD_CHUNK_BYTES = 384 * 1024;

export function BackupSettingsPanel({ post }: BackupSettingsPanelProps) {
  useI18n();
  const [webdav, setWebdav] = useState<WebDavConfig | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [snapshots, setSnapshots] = useState<WebDavSnapshot[] | null>(null);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [snapshotsError, setSnapshotsError] = useState<string | null>(null);
  const [previewingName, setPreviewingName] = useState<string | null>(null);
  const [deletingName, setDeletingName] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTarget, setCreateTarget] = useState<'local' | 'webdav'>('local');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingRef = useRef(new Map<string, Pending>());

  const sendRequest = useCallback(
    (message: BackupOutgoing, pending: Pending): boolean => {
      if (!post(message)) return false;
      pendingRef.current.set(message.requestId, pending);
      return true;
    },
    [post],
  );

  const requestSnapshots = useCallback(() => {
    setSnapshotsLoading(true);
    setSnapshotsError(null);
    const requestId = crypto.randomUUID();
    if (!sendRequest({ type: 'webdav_list', requestId }, { kind: 'list' })) {
      setSnapshotsLoading(false);
      setSnapshotsError(t('backupErrDisconnected'));
    }
  }, [sendRequest]);

  const applyConfig = useCallback(
    (config: WebDavConfig | null) => {
      setWebdav(config);
      setTestResult(null);
      if (config) {
        setEditing(false);
        setForm(formFromConfig(config));
        requestSnapshots();
      } else {
        setEditing(true);
        setForm(EMPTY_FORM);
        setSnapshots(null);
        setSnapshotsError(null);
      }
    },
    [requestSnapshots],
  );

  useEffect(() => {
    return subscribeBackupMessages((message) => {
      switch (message.type) {
        case 'webdav_config': {
          const pending = pendingRef.current.get(message.requestId);
          pendingRef.current.delete(message.requestId);
          if (pending?.kind !== 'config') return;
          applyConfig(message.config);
          return;
        }
        case 'webdav_test_result': {
          pendingRef.current.delete(message.requestId);
          setTesting(false);
          setTestResult(
            message.ok
              ? { ok: true, text: t('backupWebdavTestOk') }
              : { ok: false, text: describeBackupError(message.code, message.message) },
          );
          return;
        }
        case 'webdav_saved': {
          pendingRef.current.delete(message.requestId);
          setSaving(false);
          setStatus({ kind: 'ok', text: t('backupWebdavSaved') });
          applyConfig(message.config);
          return;
        }
        case 'webdav_removed': {
          pendingRef.current.delete(message.requestId);
          setRemoving(false);
          setDisconnectOpen(false);
          setStatus({ kind: 'ok', text: t('backupWebdavDisconnected') });
          applyConfig(null);
          return;
        }
        case 'webdav_snapshots': {
          pendingRef.current.delete(message.requestId);
          setSnapshots(message.snapshots);
          setSnapshotsLoading(false);
          setSnapshotsError(null);
          return;
        }
        case 'webdav_backup_result': {
          const pending = pendingRef.current.get(message.requestId);
          pendingRef.current.delete(message.requestId);
          if (pending?.kind !== 'webdavBackup') return;
          setCreateBusy(false);
          setCreateOpen(false);
          const base =
            message.removed > 0
              ? t('backupWebdavUploadedRemoved', [message.snapshotName, String(message.removed)])
              : t('backupWebdavUploaded', [message.snapshotName]);
          const suffix =
            message.cleanupFailed > 0
              ? ` · ${t('backupWebdavCleanupFailed', [String(message.cleanupFailed)])}`
              : '';
          setStatus({ kind: 'ok', text: base + suffix });
          requestSnapshots();
          return;
        }
        case 'webdav_manifest': {
          const pending = pendingRef.current.get(message.requestId);
          pendingRef.current.delete(message.requestId);
          if (pending?.kind !== 'preview') return;
          setPreviewingName(null);
          setRestoreError(null);
          setPendingRestore({
            manifest: message.manifest,
            source: 'webdav',
            name: pending.snapshotName,
          });
          return;
        }
        case 'webdav_deleted': {
          const pending = pendingRef.current.get(message.requestId);
          pendingRef.current.delete(message.requestId);
          setDeletingName(null);
          setDeleteTarget(null);
          if (pending?.kind === 'delete') {
            setSnapshots((previous) =>
              previous ? previous.filter((item) => item.name !== pending.snapshotName) : previous,
            );
          }
          setStatus({ kind: 'ok', text: t('backupWebdavDeleted') });
          return;
        }
        case 'backup_export_start': {
          const pending = pendingRef.current.get(message.requestId);
          if (pending?.kind === 'export') pending.name = message.name;
          return;
        }
        case 'backup_export_chunk': {
          const pending = pendingRef.current.get(message.requestId);
          if (pending?.kind !== 'export') return;
          try {
            pending.chunks.push(base64ToBytes(message.base64));
          } catch {
            pending.chunks = [];
          }
          return;
        }
        case 'backup_export_done': {
          const pending = pendingRef.current.get(message.requestId);
          pendingRef.current.delete(message.requestId);
          if (pending?.kind !== 'export') return;
          setCreateBusy(false);
          setCreateOpen(false);
          const name = pending.name || backupFileName();
          downloadBytes(name, 'application/zip', concatBytes(pending.chunks));
          setStatus({ kind: 'ok', text: t('backupLocalCreatedDetail', [name]) });
          return;
        }
        case 'backup_restore_result': {
          const pending = pendingRef.current.get(message.requestId);
          pendingRef.current.delete(message.requestId);
          if (!pending || (pending.kind !== 'localRestore' && pending.kind !== 'webdavRestore')) {
            return;
          }
          setRestoreBusy(false);
          setPendingRestore(null);
          setRestoreError(null);
          setStatus({ kind: 'ok', text: formatRestoreResult(message.result) });
          return;
        }
        case 'backup_error': {
          const pending = pendingRef.current.get(message.requestId);
          pendingRef.current.delete(message.requestId);
          const text = describeBackupError(message.code, message.message);
          if (!pending) {
            setStatus({ kind: 'error', text });
            return;
          }
          switch (pending.kind) {
            case 'config':
              setWebdav(null);
              setEditing(true);
              setStatus({ kind: 'error', text });
              break;
            case 'test':
              setTesting(false);
              setTestResult({ ok: false, text });
              break;
            case 'save':
              setSaving(false);
              setStatus({ kind: 'error', text });
              break;
            case 'remove':
              setRemoving(false);
              setDisconnectOpen(false);
              setStatus({ kind: 'error', text });
              break;
            case 'list':
              setSnapshotsLoading(false);
              setSnapshotsError(text);
              break;
            case 'preview':
              setPreviewingName(null);
              setStatus({ kind: 'error', text });
              break;
            case 'delete':
              setDeletingName(null);
              setDeleteTarget(null);
              setStatus({ kind: 'error', text });
              break;
            case 'webdavBackup':
            case 'export':
              setCreateBusy(false);
              setCreateError(text);
              break;
            case 'localRestore':
            case 'webdavRestore':
              setRestoreBusy(false);
              setRestoreError(text);
              break;
          }
          return;
        }
        default:
          return;
      }
    });
  }, [applyConfig, requestSnapshots]);

  useEffect(() => {
    const requestId = crypto.randomUUID();
    if (!sendRequest({ type: 'webdav_get_config', requestId }, { kind: 'config' })) {
      setWebdav(null);
      setEditing(true);
      setStatus({ kind: 'error', text: t('backupErrDisconnected') });
    }
  }, [sendRequest]);

  function updateForm(patch: Partial<FormState>) {
    setForm((previous) => ({ ...previous, ...patch }));
    setTestResult(null);
  }

  function draftConfig(): WebDavConfig {
    return {
      url: form.url.trim(),
      username: form.username.trim(),
      password: form.password,
      directory: form.directory.trim() || DEFAULT_WEBDAV_DIRECTORY,
      keepSnapshots: clampKeepDraft(form.keep),
    };
  }

  function handleTest() {
    setTesting(true);
    setTestResult(null);
    const requestId = crypto.randomUUID();
    if (!sendRequest({ type: 'webdav_test', requestId, config: draftConfig() }, { kind: 'test' })) {
      setTesting(false);
      setTestResult({ ok: false, text: t('backupErrDisconnected') });
    }
  }

  function handleSave() {
    setSaving(true);
    const requestId = crypto.randomUUID();
    if (!sendRequest({ type: 'webdav_save', requestId, config: draftConfig() }, { kind: 'save' })) {
      setSaving(false);
      setStatus({ kind: 'error', text: t('backupErrDisconnected') });
    }
  }

  function handleDisconnect() {
    setRemoving(true);
    const requestId = crypto.randomUUID();
    if (!sendRequest({ type: 'webdav_remove', requestId }, { kind: 'remove' })) {
      setRemoving(false);
      setDisconnectOpen(false);
      setStatus({ kind: 'error', text: t('backupErrDisconnected') });
    }
  }

  function handlePreviewSnapshot(name: string) {
    setPreviewingName(name);
    const requestId = crypto.randomUUID();
    if (
      !sendRequest(
        { type: 'webdav_preview', requestId, name },
        { kind: 'preview', snapshotName: name },
      )
    ) {
      setPreviewingName(null);
      setStatus({ kind: 'error', text: t('backupErrDisconnected') });
    }
  }

  function handleDeleteSnapshot(name: string) {
    setDeletingName(name);
    const requestId = crypto.randomUUID();
    if (
      !sendRequest(
        { type: 'webdav_delete', requestId, name },
        { kind: 'delete', snapshotName: name },
      )
    ) {
      setDeletingName(null);
      setDeleteTarget(null);
      setStatus({ kind: 'error', text: t('backupErrDisconnected') });
    }
  }

  function openCreate(target: 'local' | 'webdav') {
    setCreateTarget(target);
    setCreateError(null);
    setCreateOpen(true);
  }

  function handleCreateSubmit(options: BackupOptions) {
    setCreateError(null);
    setCreateBusy(true);
    const requestId = crypto.randomUUID();
    if (createTarget === 'local') {
      if (
        !sendRequest(
          { type: 'backup_create_local', requestId, options },
          { kind: 'export', name: backupFileName(), chunks: [] },
        )
      ) {
        setCreateBusy(false);
        setCreateError(t('backupErrDisconnected'));
      }
      return;
    }
    if (!sendRequest({ type: 'webdav_backup', requestId, options }, { kind: 'webdavBackup' })) {
      setCreateBusy(false);
      setCreateError(t('backupErrDisconnected'));
    }
  }

  async function handleFilesPicked(files: File[]) {
    const file = files[0];
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const manifest = readBackupManifest(bytes);
      setRestoreError(null);
      setPendingRestore({ manifest, source: 'local', bytes });
    } catch (error) {
      const code = error instanceof BackupError ? error.code : undefined;
      setStatus({
        kind: 'error',
        text: describeBackupError(code, error instanceof Error ? error.message : undefined),
      });
    }
  }

  function handleRestoreConfirm(input: RestoreConfirmInput) {
    if (!pendingRestore) return;
    setRestoreBusy(true);
    setRestoreError(null);
    const requestId = crypto.randomUUID();
    if (pendingRestore.source === 'local') {
      const bytes = pendingRestore.bytes;
      if (!bytes) {
        setRestoreBusy(false);
        setRestoreError(t('backupErrGeneric'));
        return;
      }
      const ok = sendRequest(
        {
          type: 'backup_restore_begin',
          requestId,
          totalBytes: bytes.length,
          categories: input.categories,
          strategy: input.strategy,
          ...(input.password ? { password: input.password } : {}),
        },
        { kind: 'localRestore' },
      );
      if (!ok) {
        setRestoreBusy(false);
        setRestoreError(t('backupErrDisconnected'));
        return;
      }
      void (async () => {
        for (let offset = 0; offset < bytes.length; offset += RESTORE_UPLOAD_CHUNK_BYTES) {
          const chunk = bytes.subarray(offset, offset + RESTORE_UPLOAD_CHUNK_BYTES);
          if (
            !post({
              type: 'backup_restore_chunk',
              requestId,
              base64: bytesToBase64(chunk),
            })
          ) {
            pendingRef.current.delete(requestId);
            setRestoreBusy(false);
            setRestoreError(t('backupErrDisconnected'));
            return;
          }
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, 0);
          });
        }
        if (!post({ type: 'backup_restore_commit', requestId })) {
          pendingRef.current.delete(requestId);
          setRestoreBusy(false);
          setRestoreError(t('backupErrDisconnected'));
        }
      })();
      return;
    }
    const name = pendingRestore.name;
    if (!name) {
      setRestoreBusy(false);
      setRestoreError(t('backupErrGeneric'));
      return;
    }
    const ok = sendRequest(
      {
        type: 'webdav_restore',
        requestId,
        name,
        categories: input.categories,
        strategy: input.strategy,
        ...(input.password ? { password: input.password } : {}),
      },
      { kind: 'webdavRestore' },
    );
    if (!ok) {
      setRestoreBusy(false);
      setRestoreError(t('backupErrDisconnected'));
    }
  }

  const operationBusy = createBusy || restoreBusy;
  const connectionBusy = testing || saving || removing || snapshotsLoading;

  return (
    <>
      {status && (
        <p
          role={status.kind === 'error' ? 'alert' : 'status'}
          className={cn(
            'px-1 text-[12px] leading-relaxed',
            status.kind === 'error' ? 'text-danger' : 'text-success',
          )}
        >
          {status.text}
        </p>
      )}

      <SettingsPanel
        title={t('backupLocalTitle')}
        description={t('backupLocalDesc')}
        icon={<DatabaseBackup size={15} />}
      >
        <div className="flex flex-wrap gap-2 px-3.5 py-3">
          <Button
            type="button"
            size="sm"
            className="text-[12px]"
            onClick={() => openCreate('local')}
            disabled={operationBusy}
          >
            <Download size={13} />
            {t('backupLocalCreate')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-[12px]"
            onClick={() => fileInputRef.current?.click()}
            disabled={operationBusy}
          >
            <Upload size={13} />
            {t('backupLocalRestore')}
          </Button>
          <FileInput
            inputRef={fileInputRef}
            accept=".zip,application/zip"
            onFiles={(files) => {
              void handleFilesPicked(files);
            }}
          />
        </div>
      </SettingsPanel>

      <SettingsPanel
        title={t('backupWebdavTitle')}
        description={t('backupWebdavDesc')}
        icon={<Cloud size={15} />}
      >
        {webdav === undefined ? (
          <p className="px-3.5 py-4 text-[12px] text-ink-soft">{t('backupWebdavLoading')}</p>
        ) : editing || !webdav ? (
          <div className="space-y-2.5 px-3.5 py-3">
            <div className="space-y-1">
              <Label htmlFor="ph-webdav-url">{t('backupWebdavUrlLabel')}</Label>
              <Input
                id="ph-webdav-url"
                value={form.url}
                onChange={(event) => updateForm({ url: event.target.value })}
                placeholder={t('backupWebdavUrlPlaceholder')}
                autoComplete="url"
                disabled={testing || saving}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="ph-webdav-user">{t('backupWebdavUserLabel')}</Label>
                <Input
                  id="ph-webdav-user"
                  value={form.username}
                  onChange={(event) => updateForm({ username: event.target.value })}
                  autoComplete="username"
                  disabled={testing || saving}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ph-webdav-pass">{t('backupWebdavPasswordLabel')}</Label>
                <Input
                  id="ph-webdav-pass"
                  type="password"
                  value={form.password}
                  onChange={(event) => updateForm({ password: event.target.value })}
                  autoComplete="current-password"
                  disabled={testing || saving}
                />
              </div>
            </div>
            <div className="grid grid-cols-[1fr_88px] gap-2">
              <div className="space-y-1">
                <Label htmlFor="ph-webdav-dir">{t('backupWebdavDirectoryLabel')}</Label>
                <Input
                  id="ph-webdav-dir"
                  value={form.directory}
                  onChange={(event) => updateForm({ directory: event.target.value })}
                  placeholder={t('backupWebdavDirectoryPlaceholder')}
                  disabled={testing || saving}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ph-webdav-keep">{t('backupWebdavKeepLabel')}</Label>
                <Input
                  id="ph-webdav-keep"
                  type="number"
                  min={KEEP_SNAPSHOTS_MIN}
                  max={KEEP_SNAPSHOTS_MAX}
                  value={form.keep}
                  onChange={(event) => updateForm({ keep: event.target.value })}
                  disabled={testing || saving}
                />
              </div>
            </div>
            <p className="text-[11.5px] leading-relaxed text-ink-faint">
              {t('backupWebdavKeepHint')}
            </p>
            {testResult && (
              <p
                role={testResult.ok ? 'status' : 'alert'}
                className={cn(
                  'text-[11.5px] leading-relaxed',
                  testResult.ok ? 'text-success' : 'text-danger',
                )}
              >
                {testResult.text}
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-[12px]"
                onClick={handleTest}
                disabled={testing || saving || !form.url.trim()}
              >
                <RefreshCw size={13} className={testing ? 'animate-spin' : undefined} />
                {testing ? t('backupWebdavTesting') : t('backupWebdavTest')}
              </Button>
              <Button
                type="button"
                size="sm"
                className="text-[12px]"
                onClick={handleSave}
                disabled={testing || saving || !form.url.trim()}
              >
                {saving ? t('backupCreateWorking') : t('backupWebdavSave')}
              </Button>
              {webdav && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-[12px]"
                  onClick={() => {
                    setEditing(false);
                    setForm(formFromConfig(webdav));
                    setTestResult(null);
                  }}
                  disabled={testing || saving}
                >
                  {t('backupWebdavCancel')}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3 px-3.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 text-[11.5px] leading-relaxed text-ink-soft">
                <span className="block break-all font-mono text-[11.5px] text-ink">
                  {webdav.url}
                </span>
                <span className="break-all">
                  {webdav.directory || '/'} · {t('backupWebdavKeepLabel')} {webdav.keepSnapshots}
                </span>
              </div>
              <div className="flex flex-shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-[12px]"
                  onClick={() => {
                    setForm(formFromConfig(webdav));
                    setTestResult(null);
                    setEditing(true);
                  }}
                  disabled={
                    connectionBusy ||
                    operationBusy ||
                    previewingName !== null ||
                    deletingName !== null
                  }
                >
                  {t('backupWebdavChange')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-[12px] text-danger hover:bg-danger/[0.06] hover:text-danger"
                  onClick={() => setDisconnectOpen(true)}
                  disabled={
                    connectionBusy ||
                    operationBusy ||
                    previewingName !== null ||
                    deletingName !== null
                  }
                >
                  {t('backupWebdavDisconnect')}
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                className="text-[12px]"
                onClick={() => openCreate('webdav')}
                disabled={
                  operationBusy ||
                  connectionBusy ||
                  previewingName !== null ||
                  deletingName !== null
                }
              >
                <Upload size={13} />
                {t('backupWebdavBackupNow')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-[12px]"
                onClick={requestSnapshots}
                disabled={snapshotsLoading || deletingName !== null || previewingName !== null}
              >
                <RefreshCw size={13} className={snapshotsLoading ? 'animate-spin' : undefined} />
                {t('backupWebdavRefresh')}
              </Button>
            </div>
            {snapshotsError ? (
              <p role="alert" className="text-[11.5px] leading-relaxed text-danger">
                {snapshotsError}
              </p>
            ) : snapshotsLoading ? (
              <p className="rounded-[10px] border border-dashed border-line px-3 py-4 text-center text-[12px] text-ink-faint">
                {t('backupWebdavLoading')}
              </p>
            ) : !snapshots || snapshots.length === 0 ? (
              <p className="rounded-[10px] border border-dashed border-line px-3 py-4 text-center text-[12px] text-ink-faint">
                {t('backupWebdavEmpty')}
              </p>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-[10px] border border-line">
                {snapshots.map((snapshot) => (
                  <li key={snapshot.name} className="flex items-center gap-2 px-2.5 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium text-ink">{snapshot.name}</p>
                      <p className="mt-0.5 text-[11.5px] text-ink-faint">
                        {formatSnapshotMeta(snapshot)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('backupWebdavRestoreAction')}
                      title={t('backupWebdavRestoreAction')}
                      onClick={() => handlePreviewSnapshot(snapshot.name)}
                      disabled={
                        previewingName !== null ||
                        deletingName !== null ||
                        operationBusy ||
                        connectionBusy
                      }
                    >
                      {previewingName === snapshot.name ? (
                        <RefreshCw size={13} className="animate-spin" />
                      ) : (
                        <RotateCcw size={13} />
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('backupWebdavDeleteAction')}
                      title={t('backupWebdavDeleteAction')}
                      onClick={() => setDeleteTarget(snapshot.name)}
                      disabled={
                        previewingName !== null ||
                        deletingName !== null ||
                        operationBusy ||
                        connectionBusy
                      }
                    >
                      {deletingName === snapshot.name ? (
                        <RefreshCw size={13} className="animate-spin" />
                      ) : (
                        <Trash size={13} className="text-danger" />
                      )}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </SettingsPanel>

      {createOpen && (
        <CreateBackupDialog
          target={createTarget}
          busy={createBusy}
          error={createError}
          onCancel={() => {
            if (!createBusy) {
              setCreateOpen(false);
              setCreateError(null);
            }
          }}
          onSubmit={handleCreateSubmit}
        />
      )}

      {pendingRestore && (
        <RestoreBackupDialog
          manifest={pendingRestore.manifest}
          busy={restoreBusy}
          error={restoreError}
          onCancel={() => {
            if (!restoreBusy) {
              setPendingRestore(null);
              setRestoreError(null);
            }
          }}
          onConfirm={handleRestoreConfirm}
        />
      )}

      <ConfirmDialog
        open={disconnectOpen}
        title={t('backupWebdavDisconnectTitle')}
        description={t('backupWebdavDisconnectDesc')}
        confirmLabel={t('backupWebdavDisconnect')}
        destructive
        onConfirm={() => {
          if (removing) return;
          handleDisconnect();
        }}
        onCancel={() => {
          if (!removing) setDisconnectOpen(false);
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('backupWebdavDeleteTitle')}
        description={t('backupWebdavDeleteDesc', [deleteTarget ?? ''])}
        confirmLabel={t('backupWebdavDeleteConfirm')}
        destructive
        onConfirm={() => {
          if (deleteTarget && deletingName === null) handleDeleteSnapshot(deleteTarget);
        }}
        onCancel={() => {
          if (deletingName === null) setDeleteTarget(null);
        }}
      />
    </>
  );
}
