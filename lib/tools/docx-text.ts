import { strFromU8, unzipSync } from 'fflate';

const DOCUMENT_PATH = 'word/document.xml';

/**
 * 解 XML 实体（`&amp;` `&lt;` `&#x4e2d;` 等）。不做完整 XML 解析，只用正则取
 * `<w:t>` 里的文字；Word 生成的文件里文本一定经过实体转义，不会出现裸尖括号。
 */
function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    const code = entity.startsWith('#x')
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : match;
  });
}

/**
 * 从 DOCX（zip 包里的 `word/document.xml`）抽取纯文本：
 * 按 `</w:p>` 分段，段内保留 `w:t` 文本、`w:tab` 制表与 `w:br` 换行。
 * 只用于读取用户上传的简历类文档；表格单元格会按段落顺序拼进来。
 */
export function extractDocxText(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('不是有效的 DOCX 文件（无法解压）。');
  }
  const document = files[DOCUMENT_PATH];
  if (!document) {
    throw new Error('DOCX 里没有 word/document.xml，可能不是 Word 文档或已损坏。');
  }
  const xml = strFromU8(document);

  const paragraphs: string[] = [];
  let current = '';
  const flush = () => {
    const text = current.replace(/[ \t]+$/g, '');
    paragraphs.push(text);
    current = '';
  };

  const token = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>|<\/w:p>/g;
  let match = token.exec(xml);
  while (match) {
    const full = match[0];
    if (match[1] !== undefined) {
      current += decodeXmlEntities(match[1]);
    } else if (full.startsWith('<w:tab')) {
      current += '\t';
    } else if (full.startsWith('<w:br') || full.startsWith('<w:cr')) {
      current += '\n';
    } else {
      flush();
    }
    match = token.exec(xml);
  }
  if (current.trim()) flush();

  return paragraphs
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
