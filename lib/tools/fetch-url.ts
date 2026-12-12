import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { articleToMarkdown, htmlToMarkdown } from '@/lib/page/offscreen';
import {
  basename,
  deriveFilename,
  extensionForMime,
  isTextualMime,
  joinPath,
  sanitizeFilename,
  vfsUri,
} from '@/lib/vfs/paths';
import { putBinaryFile, putTextFile, VFS_MAX_BINARY_BYTES } from '@/lib/vfs/store';
import { formatFileSize } from './format';
import { currentReadScope } from './runtime';

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
/** 抓取是工作材料，固定写工作文件区，模型只能决定文件名。 */
const FETCH_DIR = 'cache/fetch';
const PREVIEW_CHARS = 1_000;
/** 转出来的正文短于这个长度，多半是空壳页（SPA / 需要登录），要提示换路。 */
const THIN_TEXT_CHARS = 200;

const HTML_MIMES = new Set(['text/html', 'application/xhtml+xml']);

const parameters = Type.Object({
  url: Type.String({
    description: '要抓取的 http(s) 地址。必须是完整 URL，不能是站内相对路径。',
    minLength: 8,
    maxLength: 2_000,
  }),
  name: Type.Optional(
    Type.String({
      description:
        '可选的文件名提示，只决定文件名，不能决定目录：抓取结果统一放在 cache/fetch/（工作文件区），' +
        '不传时按响应头、URL 末段、时间戳推导；网页正文会存成 .md，扩展名跟实际内容走。',
      maxLength: 120,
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
  /** 网页是否被转成了 Markdown 正文。 */
  converted?: boolean;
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

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '';
}

/**
 * 抓取路径：目录恒定，名字只取主干。
 * 不采信模型给的扩展名——它常按「我要一个 md」命名，而实际内容是 HTML；
 * 扩展名跟实际存下来的内容走，抽屉和导出才不会被骗。
 */
function fetchPath(hint: string | undefined, derived: string, extension: string): string {
  const source = basename((hint ?? derived).trim() || 'page');
  const dot = source.lastIndexOf('.');
  const stem = sanitizeFilename(dot > 0 ? source.slice(0, dot) : source) || 'page';
  return joinPath(FETCH_DIR, `${stem}${extension}`);
}

/** 网页 → 可读正文：先按文章正文抽，抽不出来再整页转。 */
async function htmlToText(html: string, url: string): Promise<string | null> {
  try {
    const article = await articleToMarkdown(html, url);
    if (article?.trim()) return article;
    const whole = await htmlToMarkdown(html, url);
    return whole.trim() ? whole : null;
  } catch {
    return null;
  }
}

function errorResult(message: string, details: FetchUrlDetails): AgentToolResult<FetchUrlDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

export const fetchUrlTool: AgentTool<typeof parameters, FetchUrlDetails> = {
  name: 'fetch_url',
  label: '抓取网页文件',
  description:
    '抓取一个 http(s) 地址并保存到会话文件，只返回路径、大小和 1KB 预览，不把正文塞进对话。' +
    '网页会按阅读模式转成 Markdown 正文再存（省得你读一堆标签），PDF、图片这类二进制原样保存。' +
    '保存位置固定是工作文件区 cache/fetch/：这是给你用的素材，不是交付给用户的成果，' +
    '用户要的东西要用 write_file 写到 files/ 下。' +
    '用于：用户给了一个文件链接、页面里没有下载入口、或 web_search 拿到候选链接后要读正文但不想开标签页。' +
    '只支持 GET，不带 cookie：需要登录态、付费墙或页面渲染后才出现的内容抓不到，这类情况改用 tab open + read_page。' +
    '页面已经开着时不要用它，直接 read_page / read_tab。',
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
      const derived = deriveFilename({
        url: target,
        contentDisposition: response.headers.get('content-disposition'),
        mime: safeMime,
      });
      const derivedExtension = extensionOf(derived) || `.${extensionForMime(safeMime)}`;

      try {
        if (isTextualMime(safeMime)) {
          const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          const isHtml = HTML_MIMES.has(safeMime);
          const markdown = isHtml ? await htmlToText(text, target.href) : null;

          if (markdown) {
            const path = fetchPath(params.name, derived, '.md');
            const info = await putTextFile({
              sessionId,
              path,
              text: markdown,
              mime: 'text/markdown',
              source: 'fetch',
            });
            return {
              content: [
                {
                  type: 'text',
                  text: [
                    `已存正文到 ${vfsUri(sessionId, info.path)}（${markdown.length} 字；` +
                      `原网页 ${text.length} 字 HTML，已转成 Markdown）`,
                    '这是工作文件（cache/ 下），不是给用户的成果；' +
                      '要交付内容请自己整理后用 write_file 写到 files/。',
                    '需要更多原文用 read_file 的 range / search 模式，不要重新抓一次。',
                    markdown.trim().length < THIN_TEXT_CHARS
                      ? `注意：正文只有 ${markdown.trim().length} 字，页面可能是空壳（需要 JS 渲染或登录）；` +
                        '改用 tab open + read_page，不要反复换地址重试。'
                      : '',
                    '【预览】',
                    markdown.slice(0, PREVIEW_CHARS),
                    '【预览结束】',
                  ]
                    .filter(Boolean)
                    .join('\n'),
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
                converted: true,
              },
            };
          }

          // 转换不可用（离屏文档失败）：原样存 HTML，但扩展名用 .html，不冒充 Markdown。
          const path = fetchPath(params.name, derived, isHtml ? '.html' : derivedExtension);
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
                  isHtml ? '正文转换没成功，存的是原始 HTML，读起来会有很多标签。' : '',
                  '需要精确原文或长内容时用 read_file 分段读，不要重新抓一次。',
                  '【预览】',
                  preview,
                  `【预览结束】${suffix}`,
                ]
                  .filter(Boolean)
                  .join('\n'),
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
              converted: false,
            },
          };
        }

        const path = fetchPath(params.name, derived, derivedExtension);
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
            converted: false,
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
