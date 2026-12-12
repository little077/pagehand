import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import {
  basename,
  deriveFilename,
  isTextualMime,
  joinPath,
  normalizeVfsPath,
  vfsUri,
} from '@/lib/vfs/paths';
import { putBinaryFile, putTextFile, VFS_MAX_BINARY_BYTES } from '@/lib/vfs/store';
import { formatFileSize } from './format';
import { currentReadScope } from './runtime';

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_DEST = 'files/downloads';
const PREVIEW_CHARS = 1_000;

const parameters = Type.Object({
  url: Type.String({
    description: '要抓取的 http(s) 地址。必须是完整 URL，不能是站内相对路径。',
    minLength: 8,
    maxLength: 2_000,
  }),
  dest: Type.Optional(
    Type.String({
      description:
        '保存位置。以 / 结尾或最后一段没有扩展名时当目录（如 files/downloads），' +
        '文件名按服务端响应头、URL 末段、时间戳依次推导；最后一段带扩展名时当完整文件名（如 files/a.md）。默认 files/downloads。',
      maxLength: 300,
    }),
  ),
  max_bytes: Type.Optional(
    Type.Number({
      description: '响应体积上限，默认 10 MB，最大 25 MB。超过就中止，不会写一半文件。',
      minimum: 1_024,
      maximum: VFS_MAX_BINARY_BYTES,
    }),
  ),
});

interface FetchUrlDetails {
  url: string;
  status: number;
  path?: string;
  uri?: string;
  mime?: string;
  bytes?: number;
  kind?: 'text' | 'binary';
  /** 失败原因码，供 UI 区分展示。 */
  code?: 'invalid_url' | 'http_error' | 'too_large' | 'network' | 'no_session' | 'write_failed';
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** 目标路径：最后一段带扩展名当文件名，否则当目录并自动推导文件名。 */
function resolveDest(dest: string | undefined, filename: string): string {
  const raw = (dest ?? DEFAULT_DEST).trim();
  if (!raw) return joinPath(DEFAULT_DEST, filename);
  if (raw.endsWith('/')) return joinPath(raw, filename);
  return basename(raw).includes('.') ? normalizeVfsPath(raw) : joinPath(raw, filename);
}

function errorResult(message: string, details: FetchUrlDetails): AgentToolResult<FetchUrlDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

export const fetchUrlTool: AgentTool<typeof parameters, FetchUrlDetails> = {
  name: 'fetch_url',
  label: '抓取网页文件',
  description:
    '抓取一个 http(s) 地址并把响应保存到会话文件（VFS），只返回路径、大小和 1KB 预览，不把正文塞进对话。' +
    '用于：用户给了一个文件链接（PDF、CSV、图片）、页面里没有下载入口、' +
    '或 web_search 拿到候选链接后要读正文但不想打开标签页。' +
    '只支持 GET，不带 cookie：需要登录态、付费墙或页面渲染后才出现的内容抓不到，这类情况改用 tab open + read_page。' +
    '页面已经开着时不要用它，直接 read_page / read_tab。' +
    '二进制文件（PDF、图片、压缩包）可以保存，但读不出正文；PDF 正文仍用 pdf 工具读标签页里的文件。',
  parameters,
  replay: 'never',
  executionMode: 'sequential',

  async execute(_toolCallId, params, signal): Promise<AgentToolResult<FetchUrlDetails>> {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global') {
      return errorResult('抓取需要在会话内进行，当前没有活动会话。', {
        url: params.url,
        status: 0,
        code: 'no_session',
      });
    }

    let target: URL;
    try {
      target = new URL(params.url.trim());
    } catch {
      return errorResult(`地址不完整：${params.url}。请传完整 URL，包含 http:// 或 https://。`, {
        url: params.url,
        status: 0,
        code: 'invalid_url',
      });
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return errorResult(`只支持 http(s) 地址，不能抓取 ${target.protocol}。`, {
        url: params.url,
        status: 0,
        code: 'invalid_url',
      });
    }

    const maxBytes = Math.min(params.max_bytes ?? DEFAULT_MAX_BYTES, VFS_MAX_BINARY_BYTES);
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      let response: Response;
      try {
        response = await fetch(target.href, {
          method: 'GET',
          // 不带 cookie：抓取只读公开资源，需要登录态的页面交给页面本身。
          credentials: 'omit',
          redirect: 'follow',
          signal: controller.signal,
        });
      } catch (error) {
        if ((error as Error).name === 'AbortError' || signal?.aborted) throw error;
        return errorResult(
          `抓取失败：${target.href} 连不上。可能是地址不可达，或站点不允许扩展直接请求；` +
            '可以用 tab open 打开后再 read_page。',
          { url: target.href, status: 0, code: 'network' },
        );
      }

      if (!response.ok) {
        return errorResult(
          `目标返回 HTTP ${response.status}。先确认地址是否需要登录或已失效，不要反复重试。`,
          { url: target.href, status: response.status, code: 'http_error' },
        );
      }

      const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10);
      if (Number.isFinite(declared) && declared > maxBytes) {
        return errorResult(
          `文件有 ${formatFileSize(declared)}，超过上限 ${formatFileSize(maxBytes)}，没有下载。` +
            '确实需要时再调大 max_bytes（最大 25 MB）。',
          { url: target.href, status: response.status, code: 'too_large' },
        );
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = response.body?.getReader();
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
              controller.abort();
              return errorResult(
                `文件超过上限 ${formatFileSize(maxBytes)}，已中止下载，没有写入任何文件。`,
                { url: target.href, status: response.status, code: 'too_large' },
              );
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
      }

      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }

      signal?.throwIfAborted();

      const mime = (response.headers.get('content-type') ?? 'application/octet-stream')
        .split(';')[0]
        ?.trim()
        .toLowerCase();
      const safeMime = mime || 'application/octet-stream';
      const filename = deriveFilename({
        url: target,
        contentDisposition: response.headers.get('content-disposition'),
        mime: safeMime,
      });
      const path = resolveDest(params.dest, filename);

      try {
        if (isTextualMime(safeMime)) {
          const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          const info = await putTextFile({
            sessionId,
            path,
            text,
            mime: safeMime,
            source: 'fetch',
          });
          const preview = text.slice(0, PREVIEW_CHARS);
          const suffix =
            text.length > PREVIEW_CHARS ? `\n…（后面还有 ${text.length - PREVIEW_CHARS} 字）` : '';
          return {
            content: [
              {
                type: 'text',
                text: [
                  `已保存到 ${vfsUri(sessionId, info.path)}（${text.length} 字，${safeMime}）`,
                  '需要精确原文或长内容时用 read_file 分段读，不要重新抓一次。',
                  '【预览】',
                  preview,
                  `【预览结束】${suffix}`,
                ].join('\n'),
              },
            ],
            details: {
              url: target.href,
              status: response.status,
              path: info.path,
              uri: vfsUri(sessionId, info.path),
              mime: info.mime,
              bytes: info.bytes,
              kind: 'text',
            },
          };
        }

        const info = await putBinaryFile({
          sessionId,
          path,
          data: toBase64(bytes),
          mime: safeMime,
          source: 'fetch',
        });
        return {
          content: [
            {
              type: 'text',
              text: [
                `已保存到 ${vfsUri(sessionId, info.path)}（${formatFileSize(info.bytes)}，${safeMime}）`,
                '这是二进制文件，read_file 只能看到元信息，读不出正文；' +
                  '需要内容时用对应工具（PDF 用 pdf 读标签页里的文件，图片让用户确认是否要看）。',
              ].join('\n'),
            },
          ],
          details: {
            url: target.href,
            status: response.status,
            path: info.path,
            uri: vfsUri(sessionId, info.path),
            mime: info.mime,
            bytes: info.bytes,
            kind: 'binary',
          },
        };
      } catch (error) {
        return errorResult(`已下载但写入失败：${(error as Error).message}`, {
          url: target.href,
          status: response.status,
          code: 'write_failed',
        });
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  },
};
