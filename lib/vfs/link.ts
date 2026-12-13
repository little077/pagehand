import { basename, normalizeVfsPath, parseVfsUri } from './paths';

/**
 * 文件页的地址契约：
 * - `#/`：所有会话的文件总览，按会话分组；
 * - `#/s/<sessionId>`：一个会话的文件列表；
 * - `#/s/<sessionId>/<path>`：单个文件。
 *
 * 这里只生成 hash，不拼 `chrome-extension://` 前缀——扩展 id 换机器就变，
 * 地址必须由 UI 在点击时用 `runtime.getURL` 现拼；写进回答、trace 或导出的
 * markdown 里只有会话内相对路径，换环境仍然可读。
 */
export const VFS_PAGE_PATH = '/vfs.html';

const HASH_PREFIX = '#/s/';

function encodePath(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function decodePath(raw: string): string {
  return raw
    .split('/')
    .map((segment) => decodeURIComponent(segment))
    .join('/');
}

export function vfsPageHash(sessionId: string | null, path?: string | null): string {
  if (!sessionId) return '#/';
  const base = `${HASH_PREFIX}${encodeURIComponent(sessionId)}`;
  return path ? `${base}/${encodePath(path)}` : base;
}

export interface VfsPageTarget {
  /** 为空表示所有会话的文件总览。 */
  sessionId: string | null;
  /** 为空表示只看这个会话的文件列表。 */
  path: string | null;
}

export function parseVfsPageHash(hash: string): VfsPageTarget | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (raw === '' || raw === '/') return { sessionId: null, path: null };
  if (!raw.startsWith('/s/')) return null;

  const rest = raw.slice('/s/'.length);
  const slash = rest.indexOf('/');
  const rawSession = slash < 0 ? rest : rest.slice(0, slash);
  if (!rawSession) return null;

  let sessionId: string;
  try {
    sessionId = decodeURIComponent(rawSession);
  } catch {
    return null;
  }
  if (!sessionId) return null;

  if (slash < 0) return { sessionId, path: null };
  const rawPath = rest.slice(slash + 1);
  if (!rawPath) return { sessionId, path: null };
  try {
    return { sessionId, path: normalizeVfsPath(decodePath(rawPath)) };
  } catch {
    return null;
  }
}

/** 正文里一段文字可能带的包裹：反引号、引号、句末标点、结尾括号。 */
const WRAPPERS = /^[`"'“”‘’]+|[`"'“”‘’]+$/g;
const TRAILING_PUNCTUATION = /[)\]}>）】》〉，。；：、！？,.;:!?]+$/;
const LEADING_PARENTHESIS = /^[(<[{（【《〈]+/;

function cleanToken(input: string): string {
  return input
    .trim()
    .replace(WRAPPERS, '')
    .replace(LEADING_PARENTHESIS, '')
    .replace(TRAILING_PUNCTUATION, '')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .trim();
}

/**
 * 把回答里提到的一段文字对到会话文件上。
 *
 * 只做白名单匹配：文字必须正好是一个已存在文件的路径，或正好是某个文件的
 * 文件名且该文件名在会话里唯一。这样普通单词、命令、URL 都不会被误判成链接。
 * 改名后的旧路径（别名）同样命中，返回当前路径。
 */
export function resolveFileToken(input: string, files: readonly FileTokenTarget[]): string | null {
  return resolveFileRef(input, files)?.path ?? null;
}

/** 文件在正文匹配时最少需要知道的字段：当前路径 + 改名前的别名。 */
export interface FileTokenTarget {
  path: string;
  previousPaths?: string[];
}

export interface FileRefMatch {
  /** 当前路径；改过名时是改名后的。 */
  path: string;
  deleted: boolean;
}

/**
 * 比 `resolveFileToken` 多一层「已删除」：
 * 命中删除记号时返回 `deleted: true`，调用方渲染成灰字而不是链接。
 */
export function resolveFileRef(
  input: string,
  files: readonly FileTokenTarget[],
  deleted: readonly string[] = [],
): FileRefMatch | null {
  const token = cleanToken(input);
  if (!token || token.length > 400) return null;

  const uri = parseVfsUri(token);
  if (uri) return { path: uri.path, deleted: false };

  const exact = files.find((file) => file.path === token);
  if (exact) return { path: exact.path, deleted: false };

  const renamed = files.find((file) => file.previousPaths?.includes(token));
  if (renamed) return { path: renamed.path, deleted: false };

  if (deleted.includes(token)) return { path: token, deleted: true };

  // 带目录的文字对不上就不猜，避免 `2026/报告.md` 命中别的目录下的同名文件。
  if (token.includes('/')) return null;

  // 文件名匹配要把改名前的名字也算上，否则「只写文件名」的旧写法会在改名后失效。
  const matches = files.filter(
    (file) =>
      basename(file.path) === token ||
      file.previousPaths?.some((path) => basename(path) === token) === true,
  );
  if (matches.length === 1) return { path: matches[0]?.path ?? token, deleted: false };
  if (matches.length > 1) return null;

  const deletedMatches = deleted.filter((path) => basename(path) === token);
  return deletedMatches.length === 1 ? { path: deletedMatches[0] as string, deleted: true } : null;
}
