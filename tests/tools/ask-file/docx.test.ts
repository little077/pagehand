import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractDocxText } from '@/lib/tools/docx-text';

function docx(documentXml: string, path = 'word/document.xml'): Uint8Array {
  return zipSync({ [path]: strToU8(documentXml) });
}

describe('DOCX 文本抽取', () => {
  it('按段落拼接 w:t 文本，保留实体、制表与换行', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>张三</w:t></w:r><w:r><w:t xml:space="preserve"> · 前端开发</w:t></w:r></w:p>
    <w:p><w:r><w:t>技能：</w:t><w:tab/><w:t>React &amp; TypeScript</w:t></w:r></w:p>
    <w:p/>
    <w:p><w:r><w:t>第一行</w:t><w:br/><w:t>第二行</w:t></w:r></w:p>
    <w:p><w:r><w:t>&#x4e2d;&#25991; &lt;ok&gt;</w:t></w:r></w:p>
  </w:body>
</w:document>`;

    const text = extractDocxText(docx(xml));
    expect(text).toContain('张三 · 前端开发');
    expect(text).toContain('技能：\tReact & TypeScript');
    expect(text).toContain('第一行\n第二行');
    expect(text).toContain('中文 <ok>');
  });

  it('不是 zip 或缺少 word/document.xml 时给出明确错误', () => {
    expect(() => extractDocxText(strToU8('这不是 zip'))).toThrow('无法解压');
    expect(() => extractDocxText(docx('<x/>', 'word/other.xml'))).toThrow('word/document.xml');
  });

  it('全是空段落时返回空串', () => {
    expect(extractDocxText(docx('<w:document><w:body><w:p/><w:p/></w:body></w:document>'))).toBe(
      '',
    );
  });
});
