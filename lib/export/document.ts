import { markdownToHtml } from './markdown';
import { fileExtension, isMarkdownPath } from './plan';
import { EXPORT_CSS } from './style';
import { type ExportTable, extractTables } from './tables';

/**
 * 导出文档的正文与整页 HTML。样式在 style.ts，Markdown 渲染在 markdown.ts：
 * 打印页现在只依赖 style.ts，不必为了拿一段 CSS 把渲染器也加载进来。
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function tableToHtml(table: ExportTable): string {
  const head = table.header.map((cell) => `<th>${escapeHtml(cell)}</th>`).join('');
  const body = table.rows
    .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
    .join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/**
 * 正文按文件类型决定：Markdown 走渲染器，表格类文件走表格，
 * 其余按纯文本原样显示——不要让 `.txt` 里的星号被当成加粗。
 */
export function documentBody(path: string, text: string): string {
  if (isMarkdownPath(path)) return markdownToHtml(text);
  const extension = fileExtension(path);
  if (extension === '.csv' || extension === '.tsv' || extension === '.json') {
    const [table] = extractTables(path, text);
    if (table) return tableToHtml(table);
  }
  return `<pre class="ph-plain">${escapeHtml(text)}</pre>`;
}

/** 可下载的单文件 HTML：样式内联，发给别人也能直接打开。 */
export function renderHtmlDocument(input: { title: string; body: string }): string {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<title>${escapeHtml(input.title)}</title>`,
    `<style>${EXPORT_CSS}</style>`,
    '</head>',
    '<body>',
    `<main class="ph-page">${input.body}</main>`,
    '</body>',
    '</html>',
  ].join('');
}
