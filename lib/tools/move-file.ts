import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import {
  basename,
  joinPath,
  normalizeVfsPath,
  VFS_MAX_PATH_LENGTH,
  VfsPathError,
} from '@/lib/vfs/paths';
import { movePath, statFile } from '@/lib/vfs/store';
import { errorMessage } from './errors';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  from: Type.String({
    description: '现在的位置，文件或目录都行，如 cache/download-1.md 或 files/攻略。',
    minLength: 1,
    maxLength: VFS_MAX_PATH_LENGTH,
  }),
  to: Type.String({
    description:
      '新位置。写完整新路径（改名/移动），或写一个已存在的目录（把它放进去，自动保留原文件名）。目标已存在时会拒绝，不会覆盖。',
    minLength: 1,
    maxLength: VFS_MAX_PATH_LENGTH,
  }),
});

interface MoveFileDetails {
  from?: string;
  to?: string;
  kind?: 'text' | 'binary' | 'dir';
  files?: number;
  dirs?: number;
  /** 目标是一个已存在的目录，按 mv 语义移入。 */
  intoDir?: boolean;
  error?: string;
  code?: 'no_session' | 'invalid_path' | 'not_found' | 'conflict' | 'io';
}

function errorResult(message: string, details: MoveFileDetails): AgentToolResult<MoveFileDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

function codeOf(error: unknown): 'not_found' | 'conflict' | 'io' {
  if (error instanceof Error && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (code === 'not_found' || code === 'conflict') return code;
  }
  return 'io';
}

export const moveFileTool: AgentTool<typeof parameters, MoveFileDetails> = {
  name: 'move_file',
  label: '移动或重命名会话文件',
  description:
    '把会话里的一个文件或整个目录改名、移到别处，一步完成，不用重写内容。' +
    '适合：把 fetch_url 抓下来的乱码文件名改成有意义的名字，或把散在根目录的产物收进 files/攻略。' +
    'to 写一个已存在的目录时按 mv 语义放进去（保留原文件名）；写完整新路径时就是改名。' +
    '目录会连同里面所有内容一起搬，里面的路径前缀自动更新。' +
    '目标已存在、或要把目录移进它自己里面时会被拒绝；移动后旧路径失效，回读要用新路径。',
  parameters,
  replay: 'never',

  async execute(_toolCallId, params): Promise<AgentToolResult<MoveFileDetails>> {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return errorResult('移动会话文件需要在会话内进行。', { code: 'no_session' });
    }

    let from: string;
    let to: string;
    try {
      from = normalizeVfsPath(params.from);
      to = normalizeVfsPath(params.to);
    } catch (error) {
      const detail = error instanceof VfsPathError ? error.message : errorMessage(error);
      return errorResult(`路径不可用：${detail}`, { code: 'invalid_path' });
    }

    const source = await statFile(sessionId, from);
    if (!source) {
      return errorResult(`没有 ${from}。先用 list_files 看有哪些路径，或确认它是不是已经被移走。`, {
        from,
        to,
        code: 'not_found',
      });
    }

    const destination = await statFile(sessionId, to);
    if (destination && destination.kind !== 'dir') {
      return errorResult(
        `目标 ${to} 已经是一个文件（${destination.bytes} 字节）。move_file 不覆盖；换个名字，或先 delete_file 再移。`,
        { from, to, code: 'conflict' },
      );
    }

    const intoDir = destination?.kind === 'dir';
    const finalPath = intoDir ? joinPath(to, basename(from)) : to;

    try {
      const result = await movePath(sessionId, from, finalPath);
      const isDir = result.kind === 'dir';
      const moved = isDir
        ? `目录 ${from} 已整体搬到 ${result.to}（${result.files} 个文件、${Math.max(0, result.dirs - 1)} 个子目录）`
        : `已把 ${from} 移到 ${result.to}`;
      const reason = intoDir ? `「${to}」是已有目录，所以按原文件名放进去了。` : '';
      return {
        content: [
          {
            type: 'text',
            text:
              `${moved}。${reason}` +
              `旧路径 ${from} 不再存在，之后 read_file / move_file 都要用 ${result.to}` +
              `${isDir ? ' 或它下面的新路径' : ''}。` +
              '用户侧「文件」里的路径也会跟着变。',
          },
        ],
        details: {
          from: result.from,
          to: result.to,
          kind: result.kind,
          files: result.files,
          dirs: result.dirs,
          intoDir,
        },
      };
    } catch (error) {
      const code = codeOf(error);
      const hint =
        code === 'not_found'
          ? '目标的上层可能刚被删掉，先用 list_files 确认现状。'
          : code === 'conflict'
            ? `换一个目标名，或先处理 ${to} 下已有的内容。`
            : '稍后重试；连续失败就告诉用户这一步没成功。';
      return errorResult(`移动 ${from} → ${finalPath} 失败：${errorMessage(error)}${hint}`, {
        from,
        to: finalPath,
        code,
      });
    }
  },
};
