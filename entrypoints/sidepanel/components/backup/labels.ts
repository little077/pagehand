import {
  BACKUP_CATEGORIES,
  type BackupCategory,
  type BackupRestoreResult,
} from '@/lib/backup/types';
import { t } from '../../lib/i18n';

export function categoryLabel(category: BackupCategory): string {
  switch (category) {
    case 'sessions':
      return t('backupCatSessions');
    case 'library':
      return t('backupCatLibrary');
    case 'memories':
      return t('backupCatMemories');
    case 'settings':
      return t('backupCatSettings');
    case 'credentials':
      return t('backupCatCredentials');
  }
}

export function describeBackupError(code: string | undefined, message?: string): string {
  switch (code) {
    case 'invalidArchive':
      return t('backupErrInvalidArchive');
    case 'passwordRequired':
      return t('backupErrPasswordRequired');
    case 'wrongPassword':
      return t('backupErrWrongPassword');
    case 'unsupportedVersion':
      return t('backupErrUnsupportedVersion');
    case 'unsafePath':
      return t('backupErrUnsafePath');
    case 'corrupt':
      return t('backupErrCorrupt');
    case 'network':
      return t('backupWebdavErrNetwork');
    case 'timeout':
      return t('backupWebdavErrTimeout');
    case 'unauthorized':
      return t('backupWebdavErrUnauthorized');
    case 'notFound':
      return t('backupWebdavErrNotFound');
    case 'conflict':
      return t('backupWebdavErrConflict');
    case 'invalid':
      return t('backupWebdavErrInvalid');
    case 'unexpected':
      return t('backupWebdavErrUnexpected');
    case 'notConfigured':
      return t('backupWebdavErrNotConfigured');
    default:
      return message ? t('backupErrFailed', [message]) : t('backupErrGeneric');
  }
}

export function formatRestoreResult(result: BackupRestoreResult): string {
  const parts: string[] = [];
  for (const category of BACKUP_CATEGORIES) {
    const item = result[category];
    if (!item) continue;
    const skipped =
      item.skipped > 0 ? `（${t('backupRestoreSkipped', [String(item.skipped)])}）` : '';
    parts.push(`${categoryLabel(category)} ${item.written}${skipped}`);
  }
  return t('backupRestoreDoneDetail', [parts.join(' · ') || '—']);
}
