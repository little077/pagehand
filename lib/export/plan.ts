/**
 * 导出层的格式决策：一个会话文件能被投影成哪几种格式，以及导出后叫什么名字。
 * Agent 只负责把内容写对（Markdown / CSV / JSON），格式选择与渲染都留在这里，
 * 不让模型去编 xlsx、PDF 这类二进制。
 */
export type ExportFormat = 'xlsx' | 'html' | 'pdf';

/** 内容里可能含有表格、值得尝试导出 Excel 的扩展名。 */
const TABULAR_EXTENSIONS = new Set(['.csv', '.tsv', '.json', '.md', '.markdown', '.txt']);

/** 按行读的纯文本：不按 Markdown 渲染，也不按表格解析。 */
const PLAIN_EXTENSIONS = new Set(['.txt', '.text', '.log']);

export function fileExtension(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export function fileStem(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export function isMarkdownPath(path: string): boolean {
  const extension = fileExtension(path);
  return extension === '.md' || extension === '.markdown';
}

export function isPlainPath(path: string): boolean {
  return PLAIN_EXTENSIONS.has(fileExtension(path));
}

/**
 * 可导出的格式，顺序就是界面里的顺序。
 * 二进制文件原样下载即可，不提供转换；纯文本总能变成 HTML / PDF，
 * 只有可能含表格的文件才多一个 Excel。
 */
export function exportFormats(path: string, kind: 'text' | 'binary'): ExportFormat[] {
  if (kind !== 'text') return [];
  const formats: ExportFormat[] = [];
  if (TABULAR_EXTENSIONS.has(fileExtension(path))) formats.push('xlsx');
  formats.push('html', 'pdf');
  return formats;
}

/** 导出文件名；PDF 走浏览器打印，由用户在打印对话框里定名，所以不在这里生成。 */
export function exportFilename(path: string, format: Exclude<ExportFormat, 'pdf'>): string {
  const stem = fileStem(path) || 'pagehand-export';
  return `${stem}.${format}`;
}

export function fileTitle(path: string): string {
  return fileStem(path) || '导出文档';
}
