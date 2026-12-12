/** 文件页的格式分类：按「这份东西是什么格式」分，用户一眼能认。 */
export type VfsFormatId =
  | 'markdown'
  | 'text'
  | 'sheet'
  | 'json'
  | 'pdf'
  | 'word'
  | 'image'
  | 'web'
  | 'other';

/** 固定顺序：常用的格式排前面，只渲染有内容的分类。 */
export const VFS_FORMATS: VfsFormatId[] = [
  'markdown',
  'text',
  'sheet',
  'json',
  'pdf',
  'word',
  'image',
  'web',
  'other',
];

export const VFS_FORMAT_LABELS: Record<VfsFormatId, string> = {
  markdown: 'Markdown',
  text: '纯文本',
  sheet: '表格',
  json: 'JSON',
  pdf: 'PDF',
  word: 'Word',
  image: '图片',
  web: '网页',
  other: '其他',
};

const EXTENSION_FORMATS: Record<string, VfsFormatId> = {
  md: 'markdown',
  markdown: 'markdown',
  txt: 'text',
  text: 'text',
  log: 'text',
  csv: 'sheet',
  tsv: 'sheet',
  xls: 'sheet',
  xlsx: 'sheet',
  json: 'json',
  pdf: 'pdf',
  doc: 'word',
  docx: 'word',
  rtf: 'word',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  svg: 'image',
  bmp: 'image',
  html: 'web',
  htm: 'web',
};

const MIME_FORMATS: Record<string, VfsFormatId> = {
  'text/markdown': 'markdown',
  'text/plain': 'text',
  'text/csv': 'sheet',
  'text/tab-separated-values': 'sheet',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'sheet',
  'application/vnd.ms-excel': 'sheet',
  'application/json': 'json',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'word',
  'application/msword': 'word',
  'text/html': 'web',
};

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}

export function vfsFormatOf(file: { path: string; mime: string }): VfsFormatId {
  const ext = extensionOf(file.path);
  const fromExt = EXTENSION_FORMATS[ext];
  if (fromExt) return fromExt;

  const mime = file.mime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime.startsWith('image/')) return 'image';
  const fromMime = MIME_FORMATS[mime];
  if (fromMime) return fromMime;
  if (mime === 'application/xml' || mime === 'text/xml') return 'other';
  return 'other';
}
