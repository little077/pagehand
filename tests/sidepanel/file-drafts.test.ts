import { describe, expect, it } from 'vitest';
import {
  isPdfFile,
  MAX_FILE_BYTES,
  MAX_FILES,
  readFileBase64,
  selectPdfFiles,
} from '../../entrypoints/sidepanel/lib/file-drafts';

function pdf(name: string, size = 16): File {
  const file = new File(['x'.repeat(size)], name, { type: 'application/pdf' });
  return file;
}

describe('输入框里的 PDF 附件', () => {
  it('按 MIME 或扩展名识别 PDF', () => {
    expect(isPdfFile(pdf('合同.pdf'))).toBe(true);
    expect(isPdfFile(new File(['a'], 'a.pdf', { type: '' }))).toBe(true);
    expect(isPdfFile(new File(['a'], 'a.txt', { type: 'text/plain' }))).toBe(false);
  });

  it('超出数量上限时只收下能放下的，并说明原因', () => {
    const files = Array.from({ length: MAX_FILES + 1 }, (_, index) => pdf(`f${index}.pdf`));
    const selection = selectPdfFiles(0, files);

    expect(selection.accepted).toHaveLength(MAX_FILES);
    expect(selection.error).toContain('最多还能加');
  });

  it('超大文件被拒绝，不会悄悄截断', () => {
    const huge = pdf('大文件.pdf', MAX_FILE_BYTES + 1);
    const selection = selectPdfFiles(0, [huge]);

    expect(selection.accepted).toHaveLength(0);
    expect(selection.error).toContain('不能超过');
  });

  it('读出来的是去掉 data URL 前缀的 base64', async () => {
    const data = await readFileBase64(pdf('a.pdf', 5));
    expect(data).not.toContain('base64,');
    expect(atob(data)).toBe('xxxxx');
  });
});
