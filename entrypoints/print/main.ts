/**
 * 导出预览页：在新标签页里打开一份排好版的文档，交给浏览器的打印对话框存成 PDF。
 * 中文 PDF 不嵌字体——浏览器打印用系统字体，比前端 PDF 库稳得多。
 * 正文通过 storage.session 从侧边栏交接（键一次性，读完即删），不放在 URL 里。
 */
import { browser } from 'wxt/browser';
import { EXPORT_CSS } from '@/lib/export/style';

const KEY_PARAM = 'k';

interface PrintPayload {
  title: string;
  body: string;
}

function parsePayload(value: unknown): PrintPayload | null {
  if (typeof value !== 'object' || value === null) return null;
  const { title, body } = value as { title?: unknown; body?: unknown };
  if (typeof body !== 'string' || body.trim() === '') return null;
  return { title: typeof title === 'string' && title ? title : '导出文档', body };
}

async function takePayload(key: string): Promise<PrintPayload | null> {
  const stored = await browser.storage.session.get(key);
  await browser.storage.session.remove(key);
  return parsePayload(stored[key]);
}

async function main(): Promise<void> {
  const status = document.getElementById('status');
  const printButton = document.getElementById('print');
  const container = document.getElementById('doc');
  if (!status || !printButton || !container) return;

  const key = new URLSearchParams(window.location.search).get(KEY_PARAM);
  const payload = key ? await takePayload(key) : null;
  if (!payload) {
    status.textContent = '这次导出的内容已失效，请回到侧边栏重新导出。';
    return;
  }

  const style = document.createElement('style');
  style.textContent = EXPORT_CSS;
  document.head.append(style);

  // 正文由侧边栏生成：Markdown 走 react-markdown（原始 HTML 已被转义），其余由 escapeHtml 转义。
  container.innerHTML = payload.body;
  document.title = payload.title;
  status.textContent = payload.title;
  printButton.removeAttribute('disabled');
  printButton.addEventListener('click', () => window.print());

  await document.fonts.ready;
  await waitForImages(1_500);
  window.print();
}

/** 文档里有外链图片时给一点加载时间；最多等 1.5 秒，不让打印卡住。 */
function waitForImages(timeoutMs: number): Promise<void> {
  const pending = [...document.images].filter((image) => !image.complete);
  if (pending.length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    let remaining = pending.length;
    const done = () => {
      remaining -= 1;
      if (remaining <= 0) resolve();
    };
    for (const image of pending) {
      image.addEventListener('load', done, { once: true });
      image.addEventListener('error', done, { once: true });
    }
    window.setTimeout(resolve, timeoutMs);
  });
}

void main();
