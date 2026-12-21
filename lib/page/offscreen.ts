import { browser } from 'wxt/browser';
import {
  OFFSCREEN_CONVERT_MESSAGE,
  OFFSCREEN_CROP_MESSAGE,
  OFFSCREEN_PDF_INFO_MESSAGE,
  OFFSCREEN_PDF_READ_MESSAGE,
  OFFSCREEN_PDF_SEARCH_MESSAGE,
  OFFSCREEN_PING,
  type OffscreenConvertRequest,
  type OffscreenConvertResponse,
  type OffscreenCropRequest,
  type OffscreenCropResponse,
  type OffscreenPdfInfoRequest,
  type OffscreenPdfInfoResponse,
  type OffscreenPdfReadRequest,
  type OffscreenPdfReadResponse,
  type OffscreenPdfSearchRequest,
  type OffscreenPdfSearchResponse,
  type PdfInfoData,
  type PdfReadData,
  type PdfSearchData,
  type PdfSource,
} from './offscreen-protocol';

import { processScreenshot } from './screenshot';

const OFFSCREEN_PAGE = 'offscreen.html';
const CONVERT_TIMEOUT_MS = 20_000;
const PDF_TIMEOUT_MS = 45_000;

interface OffscreenApi {
  closeDocument(): Promise<void>;
  createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>;
}

interface RuntimeWithContexts {
  getContexts?: (filter: { contextTypes: string[] }) => Promise<unknown[]>;
}

let preparing: Promise<void> | null = null;
let activeRequests = 0;

function offscreenApi(): OffscreenApi | undefined {
  // Chrome 里 wxt 的 browser 就是 chrome 命名空间；Firefox 没有离屏文档。
  return (browser as unknown as { offscreen?: OffscreenApi }).offscreen;
}

async function hasOffscreenDocument(): Promise<boolean> {
  const runtime = browser.runtime as unknown as RuntimeWithContexts;
  if (typeof runtime.getContexts !== 'function') return false;
  const contexts = await runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  return contexts.length > 0;
}

async function createOffscreenDocument(): Promise<void> {
  const api = offscreenApi();
  if (!api) {
    throw new Error('当前浏览器不支持离屏文档');
  }

  try {
    await api.createDocument({
      url: OFFSCREEN_PAGE,
      reasons: ['DOM_PARSER'],
      justification: '在后台把页面 HTML 转成 Markdown，需要 DOM 解析环境',
    });
  } catch (error) {
    // 并发创建时第二次调用会报“只能有一个离屏文档”，说明目标已经达成。
    if (!/single offscreen|already exists/i.test(String(error))) throw error;
  }
}

function connectionLost(error: unknown) {
  return /Receiving end does not exist|Could not establish connection|message (port|channel) closed|离屏文档未应答/i.test(
    String(error),
  );
}

async function prepareDocument(): Promise<void> {
  const start = Date.now();
  const exists = await hasOffscreenDocument();
  for (let pass = 0; pass < 2; pass++) {
    if (pass || !exists) {
      try {
        await withTimeout(createOffscreenDocument(), 5000, '创建离屏文档');
      } catch (error) {
        throw new Error(`离屏文档创建失败：${String(error)}`);
      }
    }

    // 文档已存在时模块仍可能在加载。先用小消息探测，避免反复发送截图或 PDF。
    let attempts = 0;
    for (const delay of [0, 60, 150, 300, 600, 1000]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      attempts++;
      try {
        const reply = await withTimeout(
          browser.runtime.sendMessage({ type: OFFSCREEN_PING }),
          400,
          '离屏握手',
        );
        if (reply?.ready === true) {
          if (attempts > 1 || pass)
            console.info('[Pagehand] 离屏文档已就绪', {
              exists,
              attempts,
              rebuilt: !!pass,
              elapsedMs: Date.now() - start,
            });
          return;
        }
      } catch (error) {
        if (!connectionLost(error) && !String(error).includes('离屏握手超时')) throw error;
      }
    }
    console.warn('[Pagehand] 离屏握手失败', {
      exists,
      attempts,
      activeRequests,
      rebuilt: !!pass,
      elapsedMs: Date.now() - start,
    });
    if (pass || activeRequests) break;
    // 永远不要关闭仍有转换或读取任务的文档。若文档已被浏览器回收，直接重建。
    const api = offscreenApi();
    const canCheck = typeof (browser.runtime as RuntimeWithContexts).getContexts === 'function';
    if (api && (!canCheck || (await hasOffscreenDocument()))) {
      try {
        await withTimeout(api.closeDocument(), 2000, '关闭离屏文档');
      } catch (error) {
        if (!/No current offscreen document/i.test(String(error))) throw error;
      }
    }
  }
  throw new Error('离屏文档握手失败，消息监听器未就绪。请检查扩展的 offscreen.html 是否正常加载。');
}

type OffscreenRequest = OffscreenConvertRequest | OffscreenCropRequest | PdfRequest;

async function requestOffscreen<T>(
  request: OffscreenRequest,
  timeout: number,
  label: string,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    preparing ??= prepareDocument().finally(() => {
      preparing = null;
    });
    await preparing;
    activeRequests++;
    try {
      const response = await withTimeout(browser.runtime.sendMessage(request), timeout, label);
      if (!response) throw new Error('离屏文档未应答');
      return response as T;
    } catch (error) {
      if (!connectionLost(error)) throw error;
      console.warn('[Pagehand] 离屏通信中断', { type: request.type, attempt: attempt + 1 });
      if (attempt) throw new Error(`${label}失败：离屏文档通信中断，重试后仍未恢复。`);
    } finally {
      activeRequests--;
    }
  }
}

async function withTimeout<T>(task: Promise<T>, timeoutMs: number, label = '操作'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}超时`)), timeoutMs);
  });
  try {
    return await Promise.race([task, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function convert(html: string, url?: string, article?: boolean): Promise<string | null> {
  const request: OffscreenConvertRequest = {
    type: OFFSCREEN_CONVERT_MESSAGE,
    html,
    ...(url ? { url } : {}),
    ...(article ? { article: true } : {}),
  };

  const response = await requestOffscreen<OffscreenConvertResponse>(
    request,
    CONVERT_TIMEOUT_MS,
    '网页转换',
  );
  if (response.ok) return response.markdown;
  if (response.error === 'readability-failed') return null;
  throw new Error(response.error);
}

/** 整页或局部 HTML 转 Markdown；转换失败时抛错，正文抽取失败时返回 null 由调用方回退。 */
export async function htmlToMarkdown(html: string, url?: string): Promise<string> {
  const markdown = await convert(html, url, false);
  return markdown ?? '';
}

/** Readability 读取模式；正文识别失败返回 null。 */
export async function articleToMarkdown(html: string, url: string): Promise<string | null> {
  return convert(html, url, true);
}

/**
 * 裁剪/缩放截图。crop 省略表示整张图；maxDimension 限制最长边。
 */
export async function transformScreenshot(
  dataUrl: string,
  crop: { x: number; y: number; width: number; height: number } | null,
  quality = 0.8,
  maxDimension?: number,
  rows?: OffscreenCropRequest['rows'],
): Promise<{ dataUrl: string; width: number; height: number }> {
  const request: OffscreenCropRequest = {
    type: OFFSCREEN_CROP_MESSAGE,
    dataUrl,
    ...(crop ? { crop } : {}),
    ...(rows ? { rows } : {}),
    quality,
    ...(maxDimension ? { maxDimension } : {}),
  };

  // 优先在后台处理，避免大图跨上下文传输。旧环境继续使用离屏文档。
  if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
    try {
      return await withTimeout(processScreenshot(request), CONVERT_TIMEOUT_MS, '后台截图处理');
    } catch {
      console.warn('[Pagehand] 后台图片处理不可用，改用离屏文档', { cropped: !!crop });
    }
  }
  const response = await requestOffscreen<OffscreenCropResponse>(
    request,
    CONVERT_TIMEOUT_MS,
    '截图处理',
  );
  if (!response.ok) throw new Error(response.error);
  return { dataUrl: response.dataUrl, width: response.width, height: response.height };
}

/** 兼容旧调用：裁剪并返回 JPEG data URL。 */
export async function cropScreenshot(
  dataUrl: string,
  crop: { x: number; y: number; width: number; height: number },
  quality = 0.8,
): Promise<string> {
  const result = await transformScreenshot(dataUrl, crop, quality);
  return result.dataUrl;
}

type PdfRequest = OffscreenPdfInfoRequest | OffscreenPdfReadRequest | OffscreenPdfSearchRequest;

function sendPdfRequest<T>(request: PdfRequest): Promise<T> {
  return requestOffscreen<T>(request, PDF_TIMEOUT_MS, 'PDF 处理');
}

/** 来源字段：地址和字节只会有一个存在，别把空值也送进消息里。 */
function sourceFields(source: PdfSource): PdfSource {
  return {
    ...(source.url ? { url: source.url } : {}),
    ...(source.data ? { data: source.data } : {}),
    ...(source.key ? { key: source.key } : {}),
  };
}

export async function getPdfInfo(source: PdfSource): Promise<PdfInfoData> {
  const response = await sendPdfRequest<OffscreenPdfInfoResponse>({
    type: OFFSCREEN_PDF_INFO_MESSAGE,
    ...sourceFields(source),
  });
  if (!response.ok) throw new Error(response.error);
  return response.info;
}

export async function getPdfText(
  source: PdfSource,
  pageRange?: string,
  maxChars?: number,
): Promise<PdfReadData> {
  const response = await sendPdfRequest<OffscreenPdfReadResponse>({
    type: OFFSCREEN_PDF_READ_MESSAGE,
    ...sourceFields(source),
    ...(pageRange ? { pageRange } : {}),
    ...(maxChars !== undefined ? { maxChars } : {}),
  });
  if (!response.ok) throw new Error(response.error);
  return response.result;
}

export async function searchPdf(options: {
  source: PdfSource;
  query: string;
  pageRange?: string;
  regex?: boolean;
  caseInsensitive?: boolean;
  maxHits?: number;
}): Promise<PdfSearchData> {
  const response = await sendPdfRequest<OffscreenPdfSearchResponse>({
    type: OFFSCREEN_PDF_SEARCH_MESSAGE,
    ...sourceFields(options.source),
    query: options.query,
    ...(options.pageRange ? { pageRange: options.pageRange } : {}),
    ...(options.regex !== undefined ? { regex: options.regex } : {}),
    ...(options.caseInsensitive !== undefined ? { caseInsensitive: options.caseInsensitive } : {}),
    ...(options.maxHits !== undefined ? { maxHits: options.maxHits } : {}),
  });
  if (!response.ok) throw new Error(response.error);
  return response.result;
}
