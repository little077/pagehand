import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { listFiles } from '@/lib/vfs/store';
import { formatFileSize } from './format';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  path: Type.Optional(
    Type.String({
      description: '只列这个目录下的文件（如 files/downloads）；不传则列当前会话全部文件。',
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
    '列出当前会话保存过的文件（fetch_url 抓下来的、之前写下的），返回路径、类型、大小和时间。' +
    '不知道文件叫什么、或用户问“刚才存了哪些东西”时用它；知道路径就直接 read_file。' +
    '只列本机会话存储，不访问网络。',
  parameters,
  replay: 'safe',

  async execute(_toolCallId, params): Promise<AgentToolResult<ListFilesDetails>> {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return {
        isError: true,
        content: [{ type: 'text', text: '列出会话文件需要在会话内进行。' }],
        details: { path: params.path ?? '', count: 0, files: [], error: 'no_session' },
      };
    }

    const files = await listFiles(sessionId, {
      ...(params.path ? { path: params.path } : {}),
      ...(params.limit ? { limit: params.limit } : {}),
    });
    const scope = params.path ? `目录 ${params.path}` : '当前会话';
    if (files.length === 0) {
      return {
        content: [
          {
            type: 'text',
            text: `${scope}还没有文件。需要外部内容时先用 fetch_url 抓取。`,
          },
        ],
        details: { path: params.path ?? '', count: 0, files: [] },
      };
    }

    const lines = files.map(
      (file) =>
        `${file.path} · ${formatFileSize(file.bytes)} · ${file.mime} · ${formatTime(file.updatedAt)}`,
    );
    return {
      content: [
        { type: 'text', text: [`${scope}共有 ${files.length} 个文件：`, ...lines].join('\n') },
      ],
      details: {
        path: params.path ?? '',
        count: files.length,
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
