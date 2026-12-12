import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { isSkillLibraryPath, parseVfsUri } from '@/lib/vfs/paths';
import {
  listFiles,
  readTextFile,
  readTextRange,
  searchTextFile,
  statFile,
  VFS_READ_LIMIT_MAX,
} from '@/lib/vfs/store';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  path: Type.String({
    description:
      '会话内文件路径（如 files/downloads/report.md），也可以直接传 vfs:// 句柄。不要传 http 地址。',
    minLength: 1,
    maxLength: 400,
  }),
  mode: Type.Optional(
    Type.Union([Type.Literal('head'), Type.Literal('range'), Type.Literal('search')], {
      description: 'head 看开头，range 按位置读，search 按关键词找行；默认 head。',
    }),
  ),
  offset: Type.Optional(
    Type.Number({ description: 'range 模式的起始字符位置，从 0 开始。', minimum: 0 }),
  ),
  limit: Type.Optional(
    Type.Number({
      description: `本次最多返回多少字，默认 4000，上限 ${VFS_READ_LIMIT_MAX}。`,
      minimum: 1,
      maximum: VFS_READ_LIMIT_MAX,
    }),
  ),
  query: Type.Optional(
    Type.String({ description: 'search 模式要查找的文字，区分大小写。', maxLength: 200 }),
  ),
});

interface ReadFileDetails {
  path: string;
  mode: 'head' | 'range' | 'search';
  kind?: 'text' | 'binary' | 'dir';
  totalChars?: number;
  offset?: number;
  hasMore?: boolean;
  matches?: { line: number; text: string }[];
  error?: string;
  code?: 'not_found' | 'not_text' | 'no_session' | 'invalid_query' | 'wrong_scope';
}

function errorResult(message: string, details: ReadFileDetails): AgentToolResult<ReadFileDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

/** 只接受会话内路径或 vfs:// 句柄；http 地址必须走 fetch_url。 */
function resolvePath(input: string): string | null {
  const value = input.trim();
  const uri = parseVfsUri(value);
  if (uri) return uri.path;
  if (/^[a-z]+:\/\//i.test(value)) return null;
  return value;
}

async function notFoundMessage(sessionId: string, path: string): Promise<string> {
  const files = await listFiles(sessionId, { limit: 5 });
  if (files.length === 0) {
    return `没有 ${path}。当前会话还没有任何文件；需要内容时先用 fetch_url 抓取。`;
  }
  return `没有 ${path}。当前会话的文件：${files.map((file) => file.path).join('、')}。`;
}

export const readFileTool: AgentTool<typeof parameters, ReadFileDetails> = {
  name: 'read_file',
  label: '读取会话文件',
  description:
    '读取会话文件（fetch_url 保存的网页/文件，或之前写下的结果）。' +
    '工具结果里出现 vfs://… 句柄时用它；head 看开头，range 按 offset 继续读，search 找关键词所在行。' +
    '只读本机会话存储，不访问网络；二进制文件只返回元信息。' +
    '它和 read_artifact 的区别：vfs:// 用 read_file，artifact:// 用 read_artifact。',
  parameters,
  replay: 'safe',

  async execute(_toolCallId, params): Promise<AgentToolResult<ReadFileDetails>> {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return errorResult('读取会话文件需要在会话内进行。', {
        path: params.path,
        mode: 'head',
        code: 'no_session',
      });
    }

    const resolved = resolvePath(params.path);
    if (!resolved) {
      return errorResult(
        `read_file 只读会话文件，不能读 ${params.path}。网页地址请用 fetch_url。`,
        {
          path: params.path,
          mode: 'head',
          code: 'not_found',
        },
      );
    }

    const mode = params.mode ?? 'head';
    if (isSkillLibraryPath(resolved)) {
      return errorResult(
        `${resolved} 属于技能库，不是会话文件。读技能正文请用 skill 工具 action="read"（name 传技能名）。`,
        { path: resolved, mode, code: 'wrong_scope' },
      );
    }
    const info = await statFile(sessionId, resolved);
    if (!info) {
      return errorResult(await notFoundMessage(sessionId, resolved), {
        path: resolved,
        mode,
        code: 'not_found',
      });
    }
    if (info.kind === 'dir') {
      return {
        content: [
          {
            type: 'text',
            text: `${info.path} 是目录，不是文件。用 list_files({ path: "${info.path}" }) 看里面有什么。`,
          },
        ],
        details: { path: info.path, mode, kind: 'dir' },
      };
    }
    if (info.kind === 'binary') {
      return {
        content: [
          {
            type: 'text',
            text:
              `${info.path} 是二进制文件（${info.mime}，${info.bytes} 字节），读不出正文。` +
              '需要内容时用对应工具，不要反复 read_file。',
          },
        ],
        details: { path: info.path, mode, kind: 'binary' },
      };
    }

    if (mode === 'search') {
      const query = params.query?.trim() ?? '';
      if (!query) {
        return errorResult('search 模式需要 query。', {
          path: info.path,
          mode,
          kind: 'text',
          code: 'invalid_query',
        });
      }
      const result = await searchTextFile(sessionId, info.path, query, params.limit ?? 20);
      if (!result) {
        return errorResult(await notFoundMessage(sessionId, resolved), {
          path: resolved,
          mode,
          code: 'not_found',
        });
      }
      const text =
        result.matches.length > 0
          ? [
              `在 ${info.path} 里找到 ${result.matches.length} 行：`,
              ...result.matches.map((match) => `${match.line}: ${match.text}`),
            ].join('\n')
          : `没有找到包含「${query}」的行。`;
      return {
        content: [{ type: 'text', text }],
        details: {
          path: info.path,
          mode,
          kind: 'text',
          totalChars: info.bytes,
          matches: result.matches,
        },
      };
    }

    if (mode === 'head') {
      const file = await readTextFile(sessionId, info.path);
      if (!file) {
        return errorResult(await notFoundMessage(sessionId, resolved), {
          path: resolved,
          mode,
          code: 'not_found',
        });
      }
      const limit = Math.min(Math.max(1, params.limit ?? VFS_READ_LIMIT_MAX), VFS_READ_LIMIT_MAX);
      const text = file.text.slice(0, limit);
      const hasMore = file.text.length > text.length;
      return {
        content: [
          {
            type: 'text',
            text: [
              `${info.path} 共 ${file.text.length} 字${hasMore ? `，这里是前 ${text.length} 字` : ''}。`,
              hasMore
                ? `继续读：read_file({ path: "${info.path}", mode: "range", offset: ${text.length}, limit: ${limit} })`
                : '',
              '',
              text,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
        details: {
          path: info.path,
          mode,
          kind: 'text',
          totalChars: file.text.length,
          offset: 0,
          hasMore,
        },
      };
    }

    const offset = Math.max(0, params.offset ?? 0);
    const limit = Math.min(Math.max(1, params.limit ?? VFS_READ_LIMIT_MAX), VFS_READ_LIMIT_MAX);
    const result = await readTextRange(sessionId, info.path, offset, limit);
    if (!result) {
      return errorResult(await notFoundMessage(sessionId, resolved), {
        path: resolved,
        mode,
        code: 'not_found',
      });
    }
    return {
      content: [
        {
          type: 'text',
          text: `从第 ${result.offset} 字开始${result.hasMore ? '，后面还有内容' : '，已到结尾'}。\n\n${result.text}`,
        },
      ],
      details: {
        path: info.path,
        mode,
        kind: 'text',
        totalChars: result.text.length + result.offset,
        offset: result.offset,
        hasMore: result.hasMore,
      },
    };
  },
};
