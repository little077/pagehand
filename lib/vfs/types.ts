import { isDeliverablePath } from './paths';

/** 文件从哪来；只用于 UI 展示和排查，不参与权限判断。 */
export type VfsSource = 'fetch' | 'model' | 'tool' | 'upload';

/**
 * `dir` 是唯一没有内容的一种：目录条目只用来占位，让「建了空目录」这件事可被列出。
 * 它没有 contentId、字节数为 0，读取类工具一律跳过。
 */
export type VfsFileKind = 'text' | 'binary' | 'dir';

export const VFS_DIR_MIME = 'inode/directory';

/** 命名空间记录：路径 → 内容。内容本体在 vfsBlobs，按 contentId 去重。 */
export interface VfsEntry {
  /** `${sessionId}\0${path}`；路径是会话内唯一命名 */
  key: string;
  sessionId: string;
  path: string;
  mime: string;
  bytes: number;
  kind: VfsFileKind;
  contentId: string;
  /** 工具生成的文档可在同一条记录上保留续写状态，普通写入会清除它。 */
  toolState?: unknown;
  source: VfsSource;
  createdAt: number;
  updatedAt: number;
  /**
   * 这个文件以前用过的路径（改名后旧路径→当前路径的别名）。
   * 回答里的旧链接靠它继续能打开；只保留最近若干条，避免无限增长。
   */
  previousPaths?: string[];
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
  /** 改名后仍可解析的旧路径，见 `VfsEntry.previousPaths`。 */
  previousPaths?: string[];
}

export type VfsErrorCode =
  | 'not_found'
  | 'too_large'
  | 'not_text'
  | 'io'
  /** 目标已存在、或类型冲突（拿目录当文件写、把目录移进自己的子目录）。 */
  | 'conflict'
  /** 目录下还有内容，不能直接删。 */
  | 'not_empty';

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
    ...(entry.previousPaths?.length ? { previousPaths: entry.previousPaths } : {}),
  };
}

/**
 * 是不是交付物：在 `files/` 下、并且不是抓取来的。
 * 抓取内容一律算工作材料——这样历史会话里那些当年被存进 `files/` 的网页，
 * 也会按新规则归到工作文件，不需要搬动数据、也不会让旧句柄失效。
 */
export function isDeliverableFile(file: {
  path: string;
  source?: VfsSource;
  kind?: VfsFileKind;
}): boolean {
  // 目录只是路径结构，不是交付物；它出现在「成果」里会让用户以为多了个空文件。
  if (file.kind === 'dir') return false;
  return file.source !== 'fetch' && isDeliverablePath(file.path);
}

export function isDirectory(file: { kind?: VfsFileKind }): boolean {
  return file.kind === 'dir';
}
