import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { normalizeVfsPath, VFS_MAX_PATH_LENGTH, VfsPathError } from '@/lib/vfs/paths';
import { putTextFile, readTextFile, VFS_MAX_TEXT_CHARS } from '@/lib/vfs/store';
import { errorMessage } from './errors';
import { currentReadScope } from './runtime';

const SNIPPET_CONTEXT = 80;

const parameters = Type.Object({
  path: Type.String({
    description: '要改的会话文件，如 files/报告.md。必须是已存在的文本文件。',
    minLength: 1,
    maxLength: VFS_MAX_PATH_LENGTH,
  }),
  old_text: Type.String({
    description:
      '要替换的原文，必须和文件里的字符完全一致（含空格和换行）。默认要求它在文件里只出现一次；出现多次会报错并让你加长到唯一。',
    minLength: 1,
    maxLength: 4_000,
  }),
  new_text: Type.String({
    description: '替换成什么。传空字符串表示删掉这段。',
    maxLength: 20_000,
  }),
  replace_all: Type.Optional(
    Type.Boolean({
      description: '是否替换全部出现处，默认 false。只有确实要批量改同一个片段时才打开。',
    }),
  ),
});

interface EditFileDetails {
  path?: string;
  replaced?: number;
  chars?: number;
  snippet?: string;
  error?: string;
  code?:
    | 'no_session'
    | 'invalid_path'
    | 'not_found'
    | 'not_text'
    | 'no_match'
    | 'not_unique'
    | 'no_change'
    | 'io';
}

function errorResult(message: string, details: EditFileDetails): AgentToolResult<EditFileDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

export function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/** 改动位置前后的原文，让模型和用户都能一眼核对改对了没有。 */
export function editSnippet(
  text: string,
  index: number,
  length: number,
  context = SNIPPET_CONTEXT,
): string {
  const start = Math.max(0, index - context);
  const end = Math.min(text.length, index + length + context);
  const head = start > 0 ? '…' : '';
  const tail = end < text.length ? '…' : '';
  return `${head}${text.slice(start, end)}${tail}`;
}

function oneLine(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export const editFileTool: AgentTool<typeof parameters, EditFileDetails> = {
  name: 'edit_file',
  label: '修改会话文件片段',
  description:
    '把已有文件里的一段文字换成另一段，只改这一段、其余内容原样保留。' +
    '适合：报告里改一个日期、把某句结论换成新数字、删掉一段不需要的文字。' +
    'old_text 必须和原文逐字一致（含空白与换行），并且默认要求唯一；出现多次会报错，' +
    '这时把上下文扩到前后各一行，或确认后传 replace_all: true。' +
    '整篇重写用 write_file；还不知道原文长什么样时先用 read_file 读到准确片段，不要凭记忆猜。',
  parameters,
  replay: 'never',

  async execute(_toolCallId, params): Promise<AgentToolResult<EditFileDetails>> {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return errorResult('修改会话文件需要在会话内进行。', { code: 'no_session' });
    }

    let path: string;
    try {
      path = normalizeVfsPath(params.path);
    } catch (error) {
      const detail = error instanceof VfsPathError ? error.message : errorMessage(error);
      return errorResult(`路径不可用：${detail}`, { code: 'invalid_path' });
    }

    if (params.old_text === params.new_text) {
      return errorResult(`old_text 和 new_text 一样，${path} 不会变。要改就给出不同的新内容。`, {
        path,
        code: 'no_change',
      });
    }

    let file: Awaited<ReturnType<typeof readTextFile>>;
    try {
      file = await readTextFile(sessionId, path);
    } catch (error) {
      return errorResult(
        `读不了 ${path}：${errorMessage(error)}。只有文本文件能局部编辑；二进制和目录请用别的工具。`,
        { path, code: 'not_text' },
      );
    }
    if (!file) {
      return errorResult(`没有 ${path}。先用 list_files 确认路径，新文件用 write_file 写。`, {
        path,
        code: 'not_found',
      });
    }

    const text = file.text;
    const occurrences = countOccurrences(text, params.old_text);
    if (occurrences === 0) {
      return errorResult(
        `在 ${path} 里没找到这段原文：「${oneLine(params.old_text)}」。` +
          '常见原因是空白、换行或标点和原文不一致；先用 read_file({ path, mode: "search", query: "关键词" }) 看到准确原文，再原样贴进 old_text。',
        { path, code: 'no_match' },
      );
    }
    if (occurrences > 1 && params.replace_all !== true) {
      return errorResult(
        `这段原文在 ${path} 里出现了 ${occurrences} 次，edit_file 默认要求唯一。` +
          '把 old_text 向前后各扩一行让它只出现一次，或确认要全改时传 replace_all: true。',
        { path, code: 'not_unique' },
      );
    }

    const at = text.indexOf(params.old_text);
    const next =
      params.replace_all === true
        ? text.split(params.old_text).join(params.new_text)
        : `${text.slice(0, at)}${params.new_text}${text.slice(at + params.old_text.length)}`;
    const replaced = params.replace_all === true ? occurrences : 1;
    const snippet = editSnippet(next, at, params.new_text.length);

    if (next.length > VFS_MAX_TEXT_CHARS) {
      return errorResult(
        `改完是 ${next.length} 字，超过单文件上限 ${VFS_MAX_TEXT_CHARS} 字。拆成多个文件，或先用 write_file 精简。`,
        { path, code: 'io' },
      );
    }

    try {
      await putTextFile({
        sessionId,
        path,
        text: next,
        mime: file.info.mime,
        source: file.info.source,
      });
    } catch (error) {
      return errorResult(`写入 ${path} 失败：${errorMessage(error)}`, { path, code: 'io' });
    }

    const headline =
      replaced > 1
        ? `已把 ${path} 里 ${replaced} 处都换掉了。文件现在 ${next.length} 字。`
        : `已改 ${path} 的 1 处。文件现在 ${next.length} 字。`;
    return {
      content: [
        {
          type: 'text',
          text: [
            headline,
            `片段：${snippet}`,
            `要继续改就再调 edit_file；要通读一遍用 read_file({ path: "${path}" })。`,
          ].join('\n'),
        },
      ],
      details: {
        path,
        replaced,
        chars: next.length,
        snippet,
      },
    };
  },
};
