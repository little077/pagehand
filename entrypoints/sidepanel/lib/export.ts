import { browser } from 'wxt/browser';
import { documentBody, renderHtmlDocument } from '@/lib/export/document';
import { downloadBytes } from '@/lib/export/download';
import { type ExportFormat, exportFilename, fileTitle } from '@/lib/export/plan';
import { extractTables } from '@/lib/export/tables';
import { tablesToXlsx } from '@/lib/export/xlsx';

const PRINT_ENTRY = '/print.html';
const PRINT_PAYLOAD_PREFIX = 'pagehand.print.';
/** storage.session 单条上限 10MB，留一半给 HTML 标签与样式。 */
const MAX_PRINT_BODY_CHARS = 4_000_000;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface ExportInput {
  path: string;
  text: string;
  format: ExportFormat;
}

/**
 * 把一个会话文件投影成用户能直接打开的格式。转换只读文件文本、不写回 VFS，
 * 所以失败时文件本身不受影响；返回的文案直接进 toast。
 */
export async function performExport(input: ExportInput): Promise<string> {
  if (input.format === 'xlsx') {
    const tables = extractTables(input.path, input.text);
    if (tables.length === 0) {
      throw new Error('这个文件里没有表格；导出 Excel 需要 Markdown 表格、CSV 或 JSON 数组。');
    }
    const name = exportFilename(input.path, 'xlsx');
    downloadBytes(name, XLSX_MIME, tablesToXlsx(tables));
    return `已导出 ${name}`;
  }

  const title = fileTitle(input.path);
  const body = documentBody(input.path, input.text);

  if (input.format === 'html') {
    const name = exportFilename(input.path, 'html');
    const html = renderHtmlDocument({ title, body });
    downloadBytes(name, 'text/html;charset=utf-8', new TextEncoder().encode(html));
    return `已导出 ${name}`;
  }

  if (body.length > MAX_PRINT_BODY_CHARS) {
    throw new Error('这份文档太大，没法在标签页里排版；先导出 HTML 再打印。');
  }
  const key = `${PRINT_PAYLOAD_PREFIX}${crypto.randomUUID()}`;
  await browser.storage.session.set({ [key]: { title, body } });
  await browser.tabs.create({ url: browser.runtime.getURL(`${PRINT_ENTRY}?k=${key}`) });
  return '已在新标签页打开，用打印里的「另存为 PDF」保存';
}
