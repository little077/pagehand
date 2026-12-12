import { isDeliverablePath } from './paths';

/** 文件从哪来；只用于 UI 展示和排查，不参与权限判断。 */
export type VfsSource = 'fetch' | 'model' | 'tool' | 'upload';

export type VfsFileKind = 'text' | 'binary';

/** 命名空间记录：路径 → 内容。内容本体在 vfsBlobs，按 contentId 去重。 */
export interface VfsEntry {
  /** `${sessionId}\0${path}`；路径是会话内唯一命名。 */
  key: string;
  sessionId: string;
  path: string;
  mime: string;
  bytes: number;
  kind: VfsFileKind;
  contentId: string;
  source: VfsSource;
  createdAt: number;
  updatedAt: number;
}

/** 内容记录：同一段文本 / 同一份字节无论被几个路径引用都只存一份。 */
export interface VfsBlob {
  id: string;
  text?: string;
  /** base64；二进制才有。 */
  data?: string;
  bytes: number;
  createdAt: number;
}

/** 给模型和 UI 的文件信息；永远不含内容。 */
export interface VfsFileInfo {
  path: string;
  mime: string;
  bytes: number;
  kind: VfsFileKind;
  source: VfsSource;
  createdAt: number;
  updatedAt: number;
}

export type VfsErrorCode = 'not_found' | 'too_large' | 'not_text' | 'io';

export class VfsError extends Error {
  readonly code: VfsErrorCode;

  constructor(message: string, code: VfsErrorCode) {
    super(message);
    this.name = 'VfsError';
    this.code = code;
  }
}

export function toFileInfo(entry: VfsEntry): VfsFileInfo {
  return {
    path: entry.path,
    mime: entry.mime,
    bytes: entry.bytes,
    kind: entry.kind,
    source: entry.source,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

/**
 * 是不是交付物：在 `files/` 下、并且不是抓取来的。
 * 抓取内容一律算工作材料——这样历史会话里那些当年被存进 `files/` 的网页，
 * 也会按新规则归到工作文件，不需要搬动数据、也不会让旧句柄失效。
 */
export function isDeliverableFile(file: { path: string; source?: VfsSource }): boolean {
  return file.source !== 'fetch' && isDeliverablePath(file.path);
}
