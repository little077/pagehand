export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_APP_ID = 'pagehand';
export const DEFAULT_WEBDAV_DIRECTORY = 'pagehand/backups';
export const DEFAULT_KEEP_SNAPSHOTS = 10;
export const KEEP_SNAPSHOTS_MIN = 1;
export const KEEP_SNAPSHOTS_MAX = 100;

export type BackupCategory = 'sessions' | 'library' | 'memories' | 'settings' | 'credentials';

export const BACKUP_CATEGORIES: readonly BackupCategory[] = [
  'sessions',
  'library',
  'memories',
  'settings',
  'credentials',
];

export type RestoreStrategy = 'merge' | 'replace';

export interface BackupEncryptionMeta {
  algo: 'AES-GCM';
  kdf: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
  salt: string;
  iv: string;
}

export interface BackupCategorySummary {
  included: boolean;
  count: number;
}

export interface BackupSessionsSummary extends BackupCategorySummary {
  /** 备份里是否包含会话 files/ 产物。 */
  files: boolean;
  /** 备份里是否包含会话 cache/ 工作缓存。 */
  cache: boolean;
}

export interface BackupCategoriesSummary {
  sessions: BackupSessionsSummary;
  library: BackupCategorySummary;
  memories: BackupCategorySummary;
  settings: BackupCategorySummary;
  credentials: BackupCategorySummary;
}

export interface BackupManifest {
  formatVersion: number;
  app: 'pagehand';
  appVersion: string;
  createdAt: number;
  name: string;
  description: string;
  encrypted: boolean;
  encryption?: BackupEncryptionMeta;
  categories: BackupCategoriesSummary;
}

export interface BackupOptions {
  name: string;
  description?: string;
  categories: BackupCategory[];
  /** 会话分类的子选项：是否包含 files/ 产物与 cache/ 工作缓存。 */
  includeFiles: boolean;
  includeCache: boolean;
  password?: string;
}

export interface RestorePlan {
  strategy: RestoreStrategy;
  categories: BackupCategory[];
  password?: string;
}

export interface BackupCategoryResult {
  written: number;
  skipped: number;
}

export interface BackupRestoreResult {
  sessions?: BackupCategoryResult;
  library?: BackupCategoryResult;
  memories?: BackupCategoryResult;
  settings?: BackupCategoryResult;
  credentials?: BackupCategoryResult;
}

export interface WebDavConfig {
  url: string;
  username: string;
  password: string;
  /** 远端目录（相对服务器地址），默认 pagehand/backups。 */
  directory: string;
  /** 只保留最近多少份 Pagehand 生成的远端快照。 */
  keepSnapshots: number;
}

export interface WebDavSnapshot {
  name: string;
  size?: number;
  lastModified?: number;
}

export interface WebDavBackupResult {
  snapshotName: string;
  bytes: number;
  removed: number;
  cleanupFailed: number;
}

export type BackupErrorCode =
  | 'invalidArchive'
  | 'passwordRequired'
  | 'wrongPassword'
  | 'unsupportedVersion'
  | 'unsafePath'
  | 'corrupt';

export class BackupError extends Error {
  readonly code: BackupErrorCode;

  constructor(code: BackupErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'BackupError';
    this.code = code;
  }
}
