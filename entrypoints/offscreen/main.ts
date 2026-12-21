import { browser } from 'wxt/browser';
import { articleToMarkdown, htmlToMarkdown } from '@/lib/page/markdown';
import {
  isConvertRequest,
  isCropRequest,
  isPdfInfoRequest,
  isPdfReadRequest,
  isPdfSearchRequest,
  OFFSCREEN_PING,
  type OffscreenConvertRequest,
  type OffscreenConvertResponse,
} from '@/lib/page/offscreen-protocol';
import { processScreenshot } from '@/lib/page/screenshot';
import { handlePdfInfo, handlePdfRead, handlePdfSearch, pdfErrorMessage } from './pdf';

function convert(request: OffscreenConvertRequest): OffscreenConvertResponse {
  if (request.article) {
    const markdown = articleToMarkdown(request.html, request.url ?? '');
    return markdown === null ? { ok: false, error: 'readability-failed' } : { ok: true, markdown };
  }
  return { ok: true, markdown: htmlToMarkdown(request.html, request.url) };
}

browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === OFFSCREEN_PING) {
    sendResponse({ ready: true });
    return undefined;
  }
  if (isConvertRequest(message)) {
    try {
      sendResponse(convert(message));
    } catch (error) {
      sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
    return undefined;
  }

  if (isCropRequest(message)) {
    processScreenshot(message, document.createElement('canvas'))
      .then((image) => sendResponse({ ok: true, ...image }))
      .catch((error: unknown) => {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      });
    return true;
  }

  if (isPdfInfoRequest(message)) {
    handlePdfInfo(message)
      .then((info) => sendResponse({ ok: true, info }))
      .catch((error: unknown) => sendResponse({ ok: false, error: pdfErrorMessage(error) }));
    return true;
  }

  if (isPdfReadRequest(message)) {
    handlePdfRead(message, message.pageRange, message.maxChars)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error: unknown) => sendResponse({ ok: false, error: pdfErrorMessage(error) }));
    return true;
  }

  if (isPdfSearchRequest(message)) {
    handlePdfSearch(message, message.query, message.pageRange, {
      regex: message.regex,
      caseInsensitive: message.caseInsensitive,
      maxHits: message.maxHits,
    })
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error: unknown) => sendResponse({ ok: false, error: pdfErrorMessage(error) }));
    return true;
  }

  return undefined;
});
