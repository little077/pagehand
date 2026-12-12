import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { normalizeVfsPath, VFS_MAX_PATH_LENGTH, VfsPathError } from '@/lib/vfs/paths';
import { listFiles, removeFile, statFile } from '@/lib/vfs/store';
import { formatFileSize } from './format';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  path: Type.String({
    description:
      '要删除的路径，文件或空目录都行，如 files/old.md。不支持通配符，也不会级联删目录内容。',
    minLength: 1,
    maxLength: VFS_MAX_PATH_LENGTH,
  }),
});

interface DeleteFileDetails {
  path?: string;
  bytes?: number;
  kind?: 'text' | 'binary' | 'dir';
  error?: string;
  code?: 'no_session' | 'invalid_path' | 'not_found' | 'not_empty' | 'io';
}

function errorResult(
  message: string,
  details: DeleteFileDetails,
): AgentToolResult<DeleteFileDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

async function notFoundMessage(sessionId: string, path: string): Promise<string> {
  const files = await listFiles(sessionId, { limit: 5 });
  if (files.length === 0) {
    return `没有 ${path}。当前会话没有任何文件，不需要删除。`;
  }
  return `没有 ${path}。当前会话的文件：${files.map((file) => file.path).join('、')}。要删哪个就传完整路径。`;
}

export const deleteFileTool: AgentTool<typeof parameters, DeleteFileDetails> = {
  name: 'delete_file',
  label: '删除会话文件',
  description:
    '删除一个会话文件，或一个已经空了的目录。用户说“把那个临时文件删了”“不要这份了”，或写错路径要先清掉再重写时用它。' +
    '目录非空时会拒绝并说明还剩几项——先删里面的内容，或用 move_file 整棵搬走；不支持通配符和级联删除。' +
    '删除不可撤销，执行前会向用户确认。' +
    '只是不再需要内容、但用户没要求删除时，不要主动删。',
  parameters,
  replay: 'never',

  async execute(_toolCallId, params): Promise<AgentToolResult<DeleteFileDetails>> {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return errorResult('删除会话文件需要在会话内进行。', { code: 'no_session' });
    }

    let path: string;
    try {
      path = normalizeVfsPath(params.path);
    } catch (error) {
      const detail = error instanceof VfsPathError ? error.message : String(error);
      return errorResult(`路径不可用：${detail}`, { code: 'invalid_path' });
    }

    const info = await statFile(sessionId, path);
    if (!info) {
      return errorResult(await notFoundMessage(sessionId, path), { path, code: 'not_found' });
    }

    try {
      const removed = await removeFile(sessionId, path);
      if (!removed) {
        return errorResult(await notFoundMessage(sessionId, path), { path, code: 'not_found' });
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'not_empty') {
        return errorResult(error.message, { path, kind: info.kind, code: 'not_empty' });
      }
      const detail = error instanceof Error ? error.message : String(error);
      return errorResult(`删除 ${path} 失败：${detail}`, { path, kind: info.kind, code: 'io' });
    }

    return {
      content: [
        {
          type: 'text',
          text:
            info.kind === 'dir'
              ? `已删除空目录 ${path}。这一步不可撤销。`
              : `已删除 ${path}（${formatFileSize(info.bytes)}）。这一步不可撤销；需要内容只能重新抓取或重新生成。`,
        },
      ],
      details: { path, bytes: info.bytes, kind: info.kind },
    };
  },
};
