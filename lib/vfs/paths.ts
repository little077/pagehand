/**
 * VFS 路径是「会话内相对路径」，不是操作系统路径：
 * - 允许 `/files/a.md` 这种前面带斜杠的写法，归一后去掉；
 * - 反斜杠一律当分隔符换成 `/`；
 * - 不允许 `..`、盘符、控制字符；任何一段超长或整体超长都拒绝。
 *
 * 这些规则是安全边界而非风格约定：路径最终会拼进 IndexedDB key，
 * 也会被模型生成，不能让它逃出当前会话的命名空间。
 */
export const VFS_MAX_PATH_LENGTH = 400;
export const VFS_MAX_SEGMENT_LENGTH = 120;

/**
 * 两个命名空间按「给谁看」分开，而不是按内容类型：
 * - `files/` 交付物：用户要的东西，抽屉默认展示，角标只数它；
 * - `cache/` 工作文件：抓取原文、中间产物，机器自己要用的，抽屉里折叠。
 * 抓取工具固定写 cache，模型改不了目录，避免工作材料和成果混在一起。
 */
export const DELIVERABLE_DIR = 'files';
export const WORK_DIR = 'cache';

/**
 * 库作用域：跨会话长期保存的内容，目前只有技能。
 * 会话 id 是 `crypto.randomUUID()`，不会与它同名；写入方还要额外限定前缀，
 * 见 `isSkillLibraryPath`。它不是第三个命名空间——只是同一个 VFS 的另一个作用域。
 */
export const LIBRARY_SCOPE = 'library';
/** 技能固定放在库作用域的 `skills/` 下，路径形如 `skills/<slug>/SKILL.md`。 */
export const SKILLS_DIR = 'skills';
/** 跨会话档案放在库作用域的 `profile/` 下，路径形如 `profile/<name>.md`。 */
export const PROFILE_DIR = 'profile';

/** 会话文件工具（read_file / write_file）不得读写技能库，避免两套作用域混在一条路径上。 */
export function isSkillLibraryPath(path: string): boolean {
  const normalized = path.replace(/^\/+/, '');
  return normalized === SKILLS_DIR || normalized.startsWith(`${SKILLS_DIR}/`);
}

export function isDeliverablePath(path: string): boolean {
  const normalized = path.replace(/^\/+/, '');
  return normalized === DELIVERABLE_DIR || normalized.startsWith(`${DELIVERABLE_DIR}/`);
}

export class VfsPathError extends Error {
  readonly code: 'empty' | 'traversal' | 'invalid' | 'too_long';

  constructor(message: string, code: 'empty' | 'traversal' | 'invalid' | 'too_long') {
    super(message);
    this.name = 'VfsPathError';
    this.code = code;
  }
}

const DRIVE_PREFIX = /^[a-zA-Z]:/;
/** Windows 与 URL 里都可能出现的保留字符；文件名里出现时替换成 `-`。 */
const FILENAME_UNSAFE = /[\\/:*?"<>|]/g;

/** 控制字符不进路径也不进文件名；用码点判断，避免正则里写不可见字符。 */
function isControlCode(code: number): boolean {
  return code < 0x20 || code === 0x7f;
}

function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (isControlCode(value.charCodeAt(index))) return true;
  }
  return false;
}

function stripControlChars(value: string): string {
  let out = '';
  for (const char of value) {
    out += isControlCode(char.codePointAt(0) ?? 0) ? '-' : char;
  }
  return out;
}

export function normalizeVfsPath(input: string): string {
  const raw = input.trim().replace(/\\/g, '/');
  if (!raw) throw new VfsPathError('路径不能为空。', 'empty');
  if (DRIVE_PREFIX.test(raw)) {
    throw new VfsPathError('路径是会话内相对路径，不能以盘符开头。', 'invalid');
  }
  if (hasControlChar(raw)) {
    throw new VfsPathError('路径包含控制字符。', 'invalid');
  }

  const segments: string[] = [];
  for (const segment of raw.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      throw new VfsPathError('路径不能包含 ..。', 'traversal');
    }
    if (segment.length > VFS_MAX_SEGMENT_LENGTH) {
      throw new VfsPathError(`路径每一段最多 ${VFS_MAX_SEGMENT_LENGTH} 个字符。`, 'too_long');
    }
    segments.push(segment);
  }
  if (segments.length === 0) throw new VfsPathError('路径不能为空。', 'empty');

  const path = segments.join('/');
  if (path.length > VFS_MAX_PATH_LENGTH) {
    throw new VfsPathError(`路径最多 ${VFS_MAX_PATH_LENGTH} 个字符。`, 'too_long');
  }
  return path;
}

/** 会话 id 用 `\0` 与路径分隔，避免拼 key 时产生歧义。 */
export function vfsKey(sessionId: string, path: string): string {
  return `${sessionId}\u0000${path}`;
}

export function vfsUri(sessionId: string, path: string): string {
  return `vfs://${sessionId}/${path}`;
}

export function parseVfsUri(uri: string): { sessionId: string; path: string } | null {
  const match = /^vfs:\/\/([^/]+)\/(.+)$/.exec(uri.trim());
  if (!match) return null;
  const sessionId = match[1];
  const rawPath = match[2];
  if (!sessionId || !rawPath) return null;
  try {
    return { sessionId, path: normalizeVfsPath(rawPath) };
  } catch {
    return null;
  }
}

export function dirname(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

export function basename(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? path : path.slice(index + 1);
}

export function joinPath(dir: string, name: string): string {
  const prefix = dir.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return normalizeVfsPath(prefix ? `${prefix}/${name}` : name);
}

/** 目录前缀匹配要带分隔符，避免 `files` 命中 `files2/x`。 */
export function isUnderPath(path: string, dir: string): boolean {
  if (!dir) return true;
  return path === dir || path.startsWith(`${dir}/`);
}

export function sanitizeFilename(name: string): string {
  const cleaned = stripControlChars(name)
    .replace(FILENAME_UNSAFE, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
    .slice(0, VFS_MAX_SEGMENT_LENGTH);
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : '';
}

const MIME_EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/json': 'json',
  'application/zip': 'zip',
  'application/gzip': 'gz',
  'application/xml': 'xml',
  'application/octet-stream': 'bin',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'text/html': 'html',
  'text/css': 'css',
  'text/csv': 'csv',
  'text/markdown': 'md',
  'text/plain': 'txt',
  'text/xml': 'xml',
};

export function extensionForMime(mime: string): string {
  const normalized = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  const known = MIME_EXTENSIONS[normalized];
  if (known) return known;
  if (normalized.endsWith('+json')) return 'json';
  if (normalized.endsWith('+xml')) return 'xml';
  if (normalized.startsWith('text/')) return 'txt';
  return 'bin';
}

/** 写文件时按扩展名给默认 MIME；认不出就按纯文本存，不猜成二进制。 */
const EXTENSION_MIMES: Record<string, string> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  text: 'text/plain',
  json: 'application/json',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  log: 'text/plain',
  css: 'text/css',
  js: 'text/javascript',
  ts: 'text/typescript',
};

export function mimeForPath(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return 'text/plain';
  return EXTENSION_MIMES[name.slice(dot + 1).toLowerCase()] ?? 'text/plain';
}

export function isTextualMime(mime: string): boolean {
  const normalized = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!normalized) return false;
  if (normalized.startsWith('text/')) return true;
  return (
    normalized === 'application/json' ||
    normalized === 'application/xml' ||
    normalized === 'application/javascript' ||
    normalized === 'application/x-www-form-urlencoded' ||
    normalized.endsWith('+json') ||
    normalized.endsWith('+xml')
  );
}

/** 从 Content-Disposition 里取文件名；`filename*` 优先于 `filename`。 */
export function filenameFromContentDisposition(header: string | null): string {
  if (!header) return '';
  const star = /(?:^|;)\s*filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header);
  if (star) {
    const charset = (star[1] ?? '').toUpperCase();
    const encoded = (star[2] ?? '').trim().replace(/^"|"$/g, '');
    if (charset === '' || charset === 'UTF-8' || charset === 'US-ASCII') {
      try {
        return decodeURIComponent(encoded);
      } catch {
        // 编码坏了就退回 url / mime 推导。
      }
    }
  }
  const plain = /(?:^|;)\s*filename\s*=\s*("([^"]*)"|([^;]+))/i.exec(header);
  if (plain) return (plain[2] ?? plain[3] ?? '').trim();
  return '';
}

/**
 * 落盘用的文件名，按可信度排序：服务端给的 Content-Disposition → URL 末段
 * （必须带扩展名，避免把 `/api/download` 存成 `download`）→ 时间戳加 MIME 扩展名。
 */
export function deriveFilename(input: {
  url: URL;
  contentDisposition?: string | null;
  mime: string;
  now?: number;
}): string {
  const fromHeader = sanitizeFilename(
    filenameFromContentDisposition(input.contentDisposition ?? null),
  );
  if (fromHeader) return fromHeader;

  try {
    const segments = input.url.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (last) {
      const decoded = decodeURIComponent(last);
      if (decoded.includes('.')) {
        const safe = sanitizeFilename(decoded);
        if (safe) return safe;
      }
    }
  } catch {
    // decodeURIComponent 遇到畸形百分号会抛，按兜底处理。
  }

  const stamp = input.now ?? Date.now();
  return `download-${stamp}.${extensionForMime(input.mime)}`;
}
