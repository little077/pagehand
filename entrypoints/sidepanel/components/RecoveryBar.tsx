import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { RunCheckpoint } from '@/lib/agent/run-recovery';
import { useI18n } from '../lib/i18n';

export function RecoveryBar({
  checkpoint,
  onChoose,
}: {
  checkpoint: RunCheckpoint;
  onChoose: (action: 'resume' | 'release') => void;
}) {
  const t = useI18n();
  const [confirm, setConfirm] = useState(false);
  function cancelOnEscape(e: React.KeyboardEvent) {
    if (e.key === 'Escape') setConfirm(false);
  }
  const guarded = !!checkpoint.write;
  return (
    <section className="mx-3 mb-2 rounded-xl border border-line bg-surface px-3 py-2 text-[13px] text-ink">
      <p role="status">
        {confirm
          ? t('recoverConfirm')
          : guarded
            ? t('recoverGuarded')
            : t('recoverInterrupted', String(checkpoint.calls))}
      </p>
      <div className="mt-2 flex gap-2">
        {confirm ? (
          <>
            <Button size="sm" onKeyDown={cancelOnEscape} onClick={() => onChoose('release')}>
              {t('recoverRelease')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onKeyDown={cancelOnEscape}
              onClick={() => setConfirm(false)}
            >
              {t('recoverCancel')}
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" onClick={() => onChoose('resume')}>
              {guarded ? t('recoverReview') : t('recoverContinue')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => (guarded ? setConfirm(true) : onChoose('release'))}
            >
              {guarded ? t('recoverReviewed') : t('recoverDismiss')}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
