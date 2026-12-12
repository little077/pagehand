import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { normalizeVfsPath, VFS_MAX_PATH_LENGTH, VfsPathError } from '@/lib/vfs/paths';
import { makeDir } from '@/lib/vfs/store';
import { errorMessage } from './errors';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  path: Type.String({
    description:
      '要创建的目录，如 files/大兴安岭攻略 或 files/2026-10。不能以 / 结尾，也不能带文件名。缺的上级目录会一起建。',
    minLength: 1,
    maxLength: VFS_MAX_PATH_LENGTH,
  }),
});

interface CreateDirDetails {
  path?: string;
  /** 这次真正新建的目录，从浅到深。 */
  created: string[];
  existed: boolean;
  error?: string;
  code?: 'no_session' | 'invalid_path' | 'conflict' | 'io';
}

function errorResult(
  message: string,
  details: CreateDirDetails,
): AgentToolResult<CreateDirDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

export const createDirTool: AgentTool<typeof parameters, CreateDirDetails> = {
  name: 'create_dir',
  label: '新建会话目录',
  description:
    '在会话文件区新建一个目录，用来把相关的文件归到一起（如 files/大兴安岭攻略）。' +
    '缺的上级目录会一起建；目录已存在时返回「已存在」而不是报错。' +
    '适合：用户要把产物按天、按主题分开，或你打算写多个文件到同一处时先建好位置。' +
    '只为放一个文件时不必建目录——直接 write_file 到 files/xxx.md 就行。' +
    '这里只是会话内的虚拟目录，不碰真实磁盘。',
  parameters,
  replay: 'never',

  async execute(_toolCallId, params): Promise<AgentToolResult<CreateDirDetails>> {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return errorResult('新建目录需要在会话内进行。', {
        created: [],
        existed: false,
        code: 'no_session',
      });
    }

    if (params.path.trim().endsWith('/')) {
      return errorResult(`path 不能以 / 结尾：${params.path}。例如 files/大兴安岭攻略。`, {
        created: [],
        existed: false,
        code: 'invalid_path',
      });
    }

    let path: string;
    try {
      path = normalizeVfsPath(params.path);
    } catch (error) {
      const detail = error instanceof VfsPathError ? error.message : errorMessage(error);
      return errorResult(`路径不可用：${detail}`, {
        created: [],
        existed: false,
        code: 'invalid_path',
      });
    }

    try {
      const result = await makeDir(sessionId, path);
      if (result.created.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: `目录 ${path} 本来就有，没有新建。要看里面有什么用 list_files({ path: "${path}" })。`,
            },
          ],
          details: { path, created: [], existed: true },
        };
      }
      const nested =
        result.created.length > 1
          ? `（同时建了上级：${result.created.slice(0, -1).join('、')}）`
          : '';
      return {
        content: [
          {
            type: 'text',
            text:
              `已新建目录 ${path}${nested}。` +
              `往里写文件用 ${path}/文件名.md；` +
              '要把已有文件搬进来用 move_file（把 to 写成这个目录，会自动带上原文件名）。',
          },
        ],
        details: { path, created: result.created, existed: false },
      };
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'conflict') {
        return errorResult(error.message, { path, created: [], existed: false, code: 'conflict' });
      }
      return errorResult(`新建 ${path} 失败：${errorMessage(error)}`, {
        path,
        created: [],
        existed: false,
        code: 'io',
      });
    }
  },
};
