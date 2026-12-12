import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { dirname, normalizeVfsPath } from '@/lib/vfs/paths';
import { listFiles } from '@/lib/vfs/store';
import { formatFileSize } from './format';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  path: Type.Optional(
    Type.String({
      description:
        '只列这个目录下的内容（如 files/攻略）；不传则列当前会话全部。文件会递归列出，目录只列直接子层。',
      maxLength: 400,
    }),
  ),
  limit: Type.Optional(
    Type.Number({ description: '最多返回多少个，默认 50，上限 200。', minimum: 1, maximum: 200 }),
  ),
});

interface ListFilesDetails {
  path: string;
  count: number;
  dirs: string[];
  files: { path: string; mime: string; bytes: number; updatedAt: number }[];
  error?: 'no_session';
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export const listFilesTool: AgentTool<typeof parameters, ListFilesDetails> = {
  name: 'list_files',
  label: '列出会话文件',
  description:
    '列出当前会话保存过的文件和目录，返回路径、类型、大小和时间。' +
    '不知道文件叫什么、想确认某个目录里有什么、或用户问“刚才存了哪些东西”时用它；知道路径就直接 read_file。' +
    '目录会单独列出，方便你判断要不要 create_dir / move_file 整理。' +
    '只列本机会话存储，不访问网络。',
  parameters,
  replay: 'safe',

  async execute(_toolCallId, params): Promise<AgentToolResult<ListFilesDetails>> {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return {
        isError: true,
        content: [{ type: 'text', text: '列出会话文件需要在会话内进行。' }],
        details: { path: params.path ?? '', count: 0, dirs: [], files: [], error: 'no_session' },
      };
    }

    const entries = await listFiles(sessionId, {
      ...(params.path ? { path: params.path } : {}),
      ...(params.limit ? { limit: params.limit } : {}),
      includeDirs: true,
    });
    const scope = params.path ? `目录 ${params.path}` : '当前会话';
    let prefix = '';
    if (params.path) {
      try {
        prefix = normalizeVfsPath(params.path);
      } catch {
        prefix = '';
      }
    }
    const dirs = entries
      .filter((entry) => entry.kind === 'dir')
      .map((entry) => entry.path)
      .filter((path) => dirname(path) === prefix);
    const files = entries.filter((entry) => entry.kind !== 'dir');

    if (files.length === 0 && dirs.length === 0) {
      return {
        content: [
          {
            type: 'text',
            text: `${scope}还是空的。需要外部内容时先用 fetch_url 抓取，或直接 write_file 写文件。`,
          },
        ],
        details: { path: prefix, count: 0, dirs: [], files: [] },
      };
    }

    const lines: string[] = [];
    for (const dir of dirs) lines.push(`[目录] ${dir}`);
    for (const file of files) {
      lines.push(
        `${file.path} · ${formatFileSize(file.bytes)} · ${file.mime} · ${formatTime(file.updatedAt)}`,
      );
    }
    const summary = [dirs.length > 0 ? `${dirs.length} 个目录` : '', `${files.length} 个文件`]
      .filter(Boolean)
      .join('、');

    return {
      content: [{ type: 'text', text: [`${scope}有 ${summary}：`, ...lines].join('\n') }],
      details: {
        path: prefix,
        count: files.length,
        dirs,
        files: files.map((file) => ({
          path: file.path,
          mime: file.mime,
          bytes: file.bytes,
          updatedAt: file.updatedAt,
        })),
      },
    };
  },
};
