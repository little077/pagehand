import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import {
  isTextualMime,
  normalizeVfsPath,
  VFS_MAX_PATH_LENGTH,
  VfsPathError,
} from '@/lib/vfs/paths';
import { listFiles, readTextFile } from '@/lib/vfs/store';
import { errorMessage } from './errors';
import { formatFileSize } from './format';
import { currentReadScope } from './runtime';

/** 扫描预算：宁可少扫几个文件并说清楚，也不要为了"全量"卡住侧边栏。 */
const SCAN_FILE_LIMIT = 120;
const SCAN_CHARS_LIMIT = 400_000;
const PER_FILE_CHARS = 200_000;
const MATCH_LIMIT_MAX = 50;
const LINE_PREVIEW = 200;

const parameters = Type.Object({
  query: Type.String({
    description: '要找的文字。content 模式是文件正文里的片段，path 模式是文件名/路径的一部分。',
    minLength: 1,
    maxLength: 200,
  }),
  mode: Type.Optional(
    Type.Union([Type.Literal('content'), Type.Literal('path')], {
      description:
        'content 搜正文（默认），path 只按文件名和路径匹配、不读内容。只记得文件叫什么时用 path，记得内容但忘了文件时用 content。',
    }),
  ),
  path: Type.Optional(
    Type.String({
      description: '只在这个目录或文件下搜，如 files/攻略。不传则搜整个会话。',
      maxLength: VFS_MAX_PATH_LENGTH,
    }),
  ),
  case_sensitive: Type.Optional(
    Type.Boolean({ description: '是否区分大小写，默认不区分。搜英文代码或 ID 时再打开。' }),
  ),
  limit: Type.Optional(
    Type.Number({
      description: `最多返回多少处命中，默认 20，上限 ${MATCH_LIMIT_MAX}。`,
      minimum: 1,
      maximum: MATCH_LIMIT_MAX,
    }),
  ),
});

interface SearchMatch {
  path: string;
  line: number;
  text: string;
}

interface SearchFilesDetails {
  query: string;
  mode: 'content' | 'path';
  scanned: number;
  matchedFiles: number;
  matches: SearchMatch[];
  /** 命中或扫描因预算被截断。 */
  truncated?: boolean;
  error?: string;
  code?: 'no_session' | 'invalid_path' | 'invalid_query' | 'io';
}

function errorResult(
  message: string,
  details: SearchFilesDetails,
): AgentToolResult<SearchFilesDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

function contains(haystack: string, needle: string, caseSensitive: boolean): boolean {
  return caseSensitive ? haystack.includes(needle) : haystack.toLowerCase().includes(needle);
}

function previewOf(line: string): string {
  const text = line.trim();
  return text.length > LINE_PREVIEW ? `${text.slice(0, LINE_PREVIEW)}…` : text;
}

export const searchFilesTool: AgentTool<typeof parameters, SearchFilesDetails> = {
  name: 'search_files',
  label: '搜索会话文件',
  description:
    '在当前会话的文件里搜索：content 按正文找是哪份文件提到了某个词，path 按文件名/路径找文件在哪。' +
    '适合：用户记得内容但忘了存在哪份里，或文件多了以后要定位「哪份写过门票价格」。' +
    '返回「路径 + 行号 + 该行内容」，拿到结果直接用 read_file 读那一段，不要整份重读。' +
    '不读二进制文件、不访问网络；扫描有上限，结果里会说明扫了多少个文件。' +
    '已知路径、只想看文件里某个词出现几次时，用 read_file 的 search 模式更省。',
  parameters,
  replay: 'safe',

  async execute(_toolCallId, params): Promise<AgentToolResult<SearchFilesDetails>> {
    const mode = params.mode ?? 'content';
    const caseSensitive = params.case_sensitive === true;
    const limit = Math.min(Math.max(1, Math.floor(params.limit ?? 20)), MATCH_LIMIT_MAX);
    const query = params.query.trim();
    const base: SearchFilesDetails = {
      query,
      mode,
      scanned: 0,
      matchedFiles: 0,
      matches: [],
    };

    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return errorResult('搜索会话文件需要在会话内进行。', { ...base, code: 'no_session' });
    }
    if (!query) {
      return errorResult('query 不能是空字符串。给一个具体的词，比如「门票」。', {
        ...base,
        code: 'invalid_query',
      });
    }

    if (params.path) {
      try {
        normalizeVfsPath(params.path);
      } catch (error) {
        const detail = error instanceof VfsPathError ? error.message : errorMessage(error);
        return errorResult(`path 不可用：${detail}`, { ...base, code: 'invalid_path' });
      }
    }

    const files = await listFiles(sessionId, {
      ...(params.path ? { path: params.path } : {}),
      limit: 200,
    });

    if (mode === 'path') {
      const hits = files
        .filter((file) => contains(file.path, query, caseSensitive))
        .slice(0, limit);
      if (hits.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: `没有路径包含「${query}」。用 list_files 看全部文件名，或改成 mode: "content" 按正文搜。`,
            },
          ],
          details: { ...base, scanned: files.length },
        };
      }
      return {
        content: [
          {
            type: 'text',
            text: [
              `有 ${hits.length} 个路径包含「${query}」：`,
              ...hits.map((file) => `${file.path} · ${formatFileSize(file.bytes)} · ${file.mime}`),
            ].join('\n'),
          },
        ],
        details: { ...base, scanned: files.length, matchedFiles: hits.length },
      };
    }

    const matches: SearchMatch[] = [];
    const matchedPaths = new Set<string>();
    let scanned = 0;
    let chars = 0;
    let partialFiles = 0;
    let truncated = false;

    for (const file of files) {
      if (scanned >= SCAN_FILE_LIMIT || chars >= SCAN_CHARS_LIMIT) {
        truncated = true;
        break;
      }
      if (!isTextualMime(file.mime)) continue;

      let text: string;
      try {
        const content = await readTextFile(sessionId, file.path);
        if (!content) continue;
        text = content.text;
      } catch {
        // 内容损坏或刚被删：跳过单个文件，不让整次搜索失败。
        continue;
      }
      scanned += 1;

      const body = text.slice(0, PER_FILE_CHARS);
      if (text.length > PER_FILE_CHARS) partialFiles += 1;
      chars += body.length;

      const lines = body.split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? '';
        if (!contains(line, query, caseSensitive)) continue;
        matchedPaths.add(file.path);
        if (matches.length >= limit) {
          truncated = true;
          break;
        }
        matches.push({ path: file.path, line: index + 1, text: previewOf(line) });
      }
      if (truncated) break;
    }

    const scopeHint = params.path ? `在 ${params.path} 下` : '';
    if (matches.length === 0) {
      return {
        content: [
          {
            type: 'text',
            text:
              `${scopeHint}扫了 ${scanned} 个文本文件，没有一行包含「${query}」` +
              `${caseSensitive ? '（当前区分大小写）' : ''}。` +
              '换个更短的词、去掉 path 限制，或用 mode: "path" 按文件名找。',
          },
        ],
        details: { ...base, scanned, truncated },
      };
    }

    const groups = new Map<string, SearchMatch[]>();
    for (const match of matches) {
      const list = groups.get(match.path) ?? [];
      list.push(match);
      groups.set(match.path, list);
    }
    const lines = [
      `${scopeHint}在 ${matchedPaths.size} 个文件里找到 ${matches.length} 处「${query}」：`,
    ];
    for (const [path, group] of groups) {
      lines.push(path);
      for (const match of group) lines.push(`  ${match.line}: ${match.text}`);
    }
    const notes: string[] = [];
    if (matches.length >= limit)
      notes.push(`只列前 ${limit} 处；调大 limit 或缩小 path 范围能看更多。`);
    if (partialFiles > 0) notes.push(`${partialFiles} 个文件超过 20 万字，只搜了前半部分。`);
    if (truncated && matches.length < limit)
      notes.push(`扫描到 ${scanned} 个文件后停止，范围可能没覆盖全。`);
    if (notes.length > 0) lines.push(`（${notes.join('')}）`);

    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      details: {
        ...base,
        scanned,
        matchedFiles: matchedPaths.size,
        matches,
        truncated,
      },
    };
  },
};
