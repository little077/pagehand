import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { BackupCategory, BackupOptions } from '@/lib/backup/types';
import { cn } from '@/lib/utils';
import { t, useI18n } from '../../lib/i18n';

interface CreateBackupDialogProps {
  target: 'local' | 'webdav';
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (options: BackupOptions) => void;
}

interface ToggleRowProps {
  title: string;
  help?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  indent?: boolean;
}

function ToggleRow({ title, help, checked, onChange, disabled, indent }: ToggleRowProps) {
  return (
    <div className={cn('flex items-start justify-between gap-3', indent && 'ml-4')}>
      <div className="min-w-0">
        <p className="text-[12px] font-medium leading-snug text-ink">{title}</p>
        {help && <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-soft">{help}</p>}
      </div>
      <Switch
        label={title}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="mt-0.5"
      />
    </div>
  );
}

export function CreateBackupDialog({
  target,
  busy,
  error,
  onCancel,
  onSubmit,
}: CreateBackupDialogProps) {
  useI18n();
  const [name, setName] = useState('');
  const [sessions, setSessions] = useState(true);
  const [includeFiles, setIncludeFiles] = useState(true);
  const [includeCache, setIncludeCache] = useState(false);
  const [library, setLibrary] = useState(true);
  const [memories, setMemories] = useState(true);
  const [settings, setSettings] = useState(true);
  const [credentials, setCredentials] = useState(false);
  const [encrypt, setEncrypt] = useState(false);
  const [password, setPassword] = useState('');

  const categories = useMemo(() => {
    const list: BackupCategory[] = [];
    if (sessions) list.push('sessions');
    if (library) list.push('library');
    if (memories) list.push('memories');
    if (settings) list.push('settings');
    if (credentials) list.push('credentials');
    return list;
  }, [sessions, library, memories, settings, credentials]);

  const canSubmit = categories.length > 0 && !busy && (!encrypt || password.length > 0);

  function submit() {
    if (!canSubmit) return;
    onSubmit({
      name: name.trim(),
      categories,
      includeFiles,
      includeCache,
      ...(encrypt && password ? { password } : {}),
    });
  }

  return (
    <Dialog
      open
      title={t('backupCreateTitle')}
      onClose={() => {
        if (!busy) onCancel();
      }}
      panelClassName="max-h-[calc(100vh-32px)] max-w-[340px] overflow-y-auto"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            {t('backupCreateCancel')}
          </Button>
          <Button type="button" onClick={submit} disabled={!canSubmit}>
            {busy
              ? t('backupCreateWorking')
              : target === 'webdav'
                ? t('backupCreateSubmitWebdav')
                : t('backupCreateSubmitLocal')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="ph-backup-name">{t('backupCreateNameLabel')}</Label>
          <Input
            id="ph-backup-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('backupCreateNamePlaceholder')}
            maxLength={80}
            disabled={busy}
          />
        </div>

        <div className="space-y-1">
          <p className="text-[12px] font-medium text-ink">{t('backupCreateCategories')}</p>
          <div className="space-y-2.5 pt-1">
            <ToggleRow
              title={t('backupCatSessions')}
              help={t('backupCatSessionsHelp')}
              checked={sessions}
              onChange={setSessions}
              disabled={busy}
            />
            {sessions && (
              <>
                <ToggleRow
                  title={t('backupCatSessionFiles')}
                  checked={includeFiles}
                  onChange={setIncludeFiles}
                  disabled={busy}
                  indent
                />
                <ToggleRow
                  title={t('backupCatSessionCache')}
                  checked={includeCache}
                  onChange={setIncludeCache}
                  disabled={busy}
                  indent
                />
              </>
            )}
            <ToggleRow
              title={t('backupCatLibrary')}
              checked={library}
              onChange={setLibrary}
              disabled={busy}
            />
            <ToggleRow
              title={t('backupCatMemories')}
              checked={memories}
              onChange={setMemories}
              disabled={busy}
            />
            <ToggleRow
              title={t('backupCatSettings')}
              checked={settings}
              onChange={setSettings}
              disabled={busy}
            />
            <ToggleRow
              title={t('backupCatCredentials')}
              help={t('backupCatCredentialsHelp')}
              checked={credentials}
              onChange={setCredentials}
              disabled={busy}
            />
          </div>
        </div>

        {categories.length === 0 && (
          <p className="text-[11.5px] text-danger">{t('backupAtLeastOne')}</p>
        )}
        {credentials && !encrypt && (
          <p className="text-[11.5px] leading-relaxed text-warning">
            {t('backupPlainCredentialsWarning')}
          </p>
        )}

        <div className="space-y-1.5 border-t border-line pt-3">
          <ToggleRow
            title={t('backupEncryptLabel')}
            help={t('backupEncryptHelp')}
            checked={encrypt}
            onChange={setEncrypt}
            disabled={busy}
          />
          {encrypt && (
            <Input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-label={t('backupPasswordLabel')}
              placeholder={t('backupPasswordPlaceholder')}
              autoComplete="new-password"
              disabled={busy}
            />
          )}
        </div>

        {error && <p className="text-[11.5px] leading-relaxed text-danger">{error}</p>}
      </div>
    </Dialog>
  );
}
