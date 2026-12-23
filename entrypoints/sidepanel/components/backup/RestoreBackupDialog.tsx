import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  BACKUP_CATEGORIES,
  type BackupCategory,
  type BackupManifest,
  type RestoreStrategy,
} from '@/lib/backup/types';
import { cn } from '@/lib/utils';
import { t, useI18n } from '../../lib/i18n';
import { categoryLabel } from './labels';

export interface RestoreConfirmInput {
  categories: BackupCategory[];
  strategy: RestoreStrategy;
  password?: string;
}

interface RestoreBackupDialogProps {
  manifest: BackupManifest;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (input: RestoreConfirmInput) => void;
}

export function RestoreBackupDialog({
  manifest,
  busy,
  error,
  onCancel,
  onConfirm,
}: RestoreBackupDialogProps) {
  useI18n();
  const included = useMemo(
    () => BACKUP_CATEGORIES.filter((category) => manifest.categories[category].included),
    [manifest],
  );
  const [selected, setSelected] = useState<Set<BackupCategory>>(() => new Set(included));
  const [password, setPassword] = useState('');
  const [strategy, setStrategy] = useState<RestoreStrategy>('merge');
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);

  const canSubmit = selected.size > 0 && !busy && (!manifest.encrypted || password.length > 0);

  function toggle(category: BackupCategory, checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(category);
      else next.delete(category);
      return next;
    });
  }

  function submit() {
    if (!canSubmit) return;
    onConfirm({
      categories: included.filter((category) => selected.has(category)),
      strategy,
      ...(manifest.encrypted && password ? { password } : {}),
    });
  }

  function handleSubmitClick() {
    if (!canSubmit) return;
    if (strategy === 'replace') setConfirmReplaceOpen(true);
    else submit();
  }

  return (
    <>
      <Dialog
        open
        title={t('backupRestoreTitle')}
        onClose={() => {
          if (!busy) onCancel();
        }}
        panelClassName="max-h-[calc(100vh-32px)] max-w-[340px] overflow-y-auto"
        footer={
          <>
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
              {t('backupCreateCancel')}
            </Button>
            <Button
              type="button"
              variant={strategy === 'replace' ? 'destructive' : 'default'}
              onClick={handleSubmitClick}
              disabled={!canSubmit}
            >
              {busy ? t('backupRestoring') : t('backupRestoreSubmit')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <p className="break-words text-[13px] font-semibold text-ink">{manifest.name}</p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-ink-soft">
              <span>
                {t('backupRestoreMeta', [
                  manifest.appVersion,
                  new Date(manifest.createdAt).toLocaleString(),
                ])}
              </span>
              {manifest.encrypted && (
                <span className="rounded-full border border-brand/30 bg-brand/[0.07] px-1.5 py-px text-[11px] font-medium text-brand-strong">
                  {t('backupRestoreEncrypted')}
                </span>
              )}
            </p>
          </div>

          {manifest.encrypted && (
            <div className="space-y-1">
              <Label htmlFor="ph-restore-password">{t('backupRestorePasswordLabel')}</Label>
              <Input
                id="ph-restore-password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={t('backupRestorePasswordPlaceholder')}
                autoComplete="current-password"
                disabled={busy}
              />
            </div>
          )}

          <div className="space-y-2 border-t border-line pt-3">
            <p className="text-[12px] font-medium text-ink">{t('backupRestoreInclude')}</p>
            {included.map((category) => {
              const summary = manifest.categories[category];
              return (
                <div key={category} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[12px] font-medium leading-snug text-ink">
                      {categoryLabel(category)}
                    </p>
                    {summary.count > 0 && (
                      <p className="text-[11.5px] text-ink-soft">
                        {t('backupCountItems', [String(summary.count)])}
                      </p>
                    )}
                  </div>
                  <Switch
                    label={categoryLabel(category)}
                    checked={selected.has(category)}
                    onCheckedChange={(checked) => toggle(category, checked)}
                    disabled={busy}
                  />
                </div>
              );
            })}
            {selected.size === 0 && (
              <p className="text-[11.5px] text-danger">{t('backupRestoreNoCategories')}</p>
            )}
          </div>

          <div className="space-y-2 border-t border-line pt-3">
            <p className="text-[12px] font-medium text-ink">{t('backupRestoreStrategy')}</p>
            <div
              role="radiogroup"
              aria-label={t('backupRestoreStrategy')}
              className="grid grid-cols-2 gap-2"
            >
              <Button
                type="button"
                role="radio"
                aria-checked={strategy === 'merge'}
                variant="outline"
                disabled={busy}
                onClick={() => setStrategy('merge')}
                className={cn(
                  'h-auto min-w-0 flex-col items-start gap-0 whitespace-normal px-2.5 py-2 text-left font-normal',
                  strategy === 'merge' && 'border-brand/45 bg-brand/[0.07]',
                )}
              >
                <span className="text-[12px] font-semibold text-ink">
                  {t('backupRestoreMerge')}
                </span>
                <span className="mt-1 text-[11px] leading-relaxed text-ink-soft">
                  {t('backupRestoreMergeHint')}
                </span>
              </Button>
              <Button
                type="button"
                role="radio"
                aria-checked={strategy === 'replace'}
                variant="outline"
                disabled={busy}
                onClick={() => setStrategy('replace')}
                className={cn(
                  'h-auto min-w-0 flex-col items-start gap-0 whitespace-normal px-2.5 py-2 text-left font-normal',
                  strategy === 'replace' && 'border-danger/45 bg-danger/[0.06]',
                )}
              >
                <span className="text-[12px] font-semibold text-ink">
                  {t('backupRestoreReplace')}
                </span>
                <span className="mt-1 text-[11px] leading-relaxed text-ink-soft">
                  {t('backupRestoreReplaceHint')}
                </span>
              </Button>
            </div>
            {strategy === 'replace' && (
              <p className="text-[11.5px] leading-relaxed text-danger">
                {t('backupRestoreReplaceWarn')}
              </p>
            )}
          </div>

          {error && <p className="text-[11.5px] leading-relaxed text-danger">{error}</p>}
        </div>
      </Dialog>

      <ConfirmDialog
        open={confirmReplaceOpen}
        title={t('backupRestoreConfirmTitle')}
        description={t('backupRestoreConfirmDesc')}
        confirmLabel={t('backupRestoreConfirmLabel')}
        destructive
        onConfirm={() => {
          setConfirmReplaceOpen(false);
          submit();
        }}
        onCancel={() => setConfirmReplaceOpen(false)}
      />
    </>
  );
}
