import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import {
  isSkillLibraryPath,
  mimeForPath,
  normalizeVfsPath,
  VFS_MAX_PATH_LENGTH,
  VfsPathError,
  vfsUri,
} from '@/lib/vfs/paths';
import { putTextFile, statFile, VFS_MAX_TEXT_CHARS } from '@/lib/vfs/store';
import { formatFileSize } from './format';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  path: Type.String({
    description:
      '会话内路径，必须带文件名，如 files/攻略.md 或 reports/day-1.md。不能是 http 地址，也不能以 / 结尾。',
    minLength: 1,
    maxLength: VFS_MAX_PATH_LENGTH,
  }),
  content: Type.String({
    description: '要写入的完整文本。同名文件会被整体覆盖，不会追加。',
    maxLength: VFS_MAX_TEXT_CHARS,
  }),
  mime: Type.Optional(
    Type.String({
      description: '可选的 MIME。不传时按扩展名推断（.md → text/markdown，认不出按纯文本）。',
      maxLength: 120,
    }),
  ),
});

interface WriteFileDetails {
  path?: string;
  uri?: string;
  chars?: number;
  bytes?: number;
  overwritten?: boolean;
  previousBytes?: number;
  error?: string;
  code?: 'no_session' | 'invalid_path' | 'too_large' | 'io' | 'wrong_scope';
}

function errorResult(
  message: string,
  details: WriteFileDetails,
): AgentToolResult<WriteFileDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

export const writeFileTool: AgentTool<typeof parameters, WriteFileDetails> = {
  name: 'write_file',
  label: '写入会话文件',
  description:
    '把一个完整文本写成会话文件，供用户下载或之后 read_file 回读。' +
    '适合：把整理好的攻略、表格数据（CSV/JSON）、报告草稿落成文件。' +
    '它只写本地会话存储，不碰真实磁盘、不上传；同名文件整体覆盖，不追加。' +
    '改已有文件里的一小段不要用它重写全文，先用 read_file 读出来再写回完整内容。',
  parameters,
  replay: 'never',

  async execute(_toolCallId, params): Promise<AgentToolResult<WriteFileDetails>> {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return errorResult('写入会话文件需要在会话内进行。', { code: 'no_session' });
    }

    if (params.path.trim().endsWith('/')) {
      return errorResult(
        `path 要写到具体文件，不能以 / 结尾：${params.path}。例如 files/攻略.md。`,
        {
          code: 'invalid_path',
        },
      );
    }

    let path: string;
    try {
      path = normalizeVfsPath(params.path);
    } catch (error) {
      const detail = error instanceof VfsPathError ? error.message : String(error);
      return errorResult(`路径不可用：${detail}`, { code: 'invalid_path' });
    }

    if (isSkillLibraryPath(path)) {
      return errorResult(
        `${path} 会写进技能库，不是会话文件。要存技能请用 skill 工具 action="write"（name + description + body），它会先向用户确认。`,
        { path, code: 'wrong_scope' },
      );
    }

    const previous = await statFile(sessionId, path);
    if (previous?.kind === 'dir') {
      return errorResult(
        `${path} 是一个目录，不能当文件写。写到它里面（如 ${path}/文件名.md），或换一个路径。`,
        { path, code: 'invalid_path' },
      );
    }
    if (previous?.kind === 'binary') {
      return errorResult(
        `${path} 已经是二进制文件（${previous.mime}），write_file 只写文本。换个路径，或先 delete_file 再写。`,
        { path, code: 'invalid_path' },
      );
    }

    const chars = params.content.length;
    if (chars > VFS_MAX_TEXT_CHARS) {
      return errorResult(
        `内容 ${chars} 字，超过单文件上限 ${VFS_MAX_TEXT_CHARS} 字。拆成多个文件分别写。`,
        { path, chars, code: 'too_large' },
      );
    }

    const mime = params.mime?.trim() || mimeForPath(path);
    let info: Awaited<ReturnType<typeof putTextFile>>;
    try {
      info = await putTextFile({ sessionId, path, text: params.content, mime, source: 'model' });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return errorResult(`写入 ${path} 失败：${detail}`, { path, code: 'io' });
    }

    const uri = vfsUri(sessionId, path);
    const lines = [
      `已写入 ${path}（${chars} 字，${formatFileSize(info.bytes)}）。`,
      previous
        ? `覆盖了原文件（原 ${previous.bytes} 字节）；需要旧内容只能靠之前读过的记录，不能自动回滚。`
        : '',
      `回读：read_file({ path: "${path}" })；用户可以在侧边栏「文件」里预览和下载。`,
      `句柄：${uri}`,
    ].filter(Boolean);

    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      details: {
        path,
        uri,
        chars,
        bytes: info.bytes,
        overwritten: previous !== null,
        ...(previous ? { previousBytes: previous.bytes } : {}),
      },
    };
  },
};
