import { describe, expect, it } from 'vitest';
import { vfsFormatOf } from '@/lib/vfs/group';

describe('文件格式分类', () => {
  it('Markdown 和纯文本分开', () => {
    expect(vfsFormatOf({ path: 'files/报告.md', mime: 'text/markdown' })).toBe('markdown');
    expect(vfsFormatOf({ path: 'files/notes.txt', mime: 'text/plain' })).toBe('text');
  });

  it('表格：csv / xlsx 一组', () => {
    expect(vfsFormatOf({ path: 'files/数据.csv', mime: 'text/csv' })).toBe('sheet');
    expect(vfsFormatOf({ path: 'files/roster.xlsx', mime: 'application/octet-stream' })).toBe(
      'sheet',
    );
  });

  it('PDF 和 Word 各自成组', () => {
    expect(vfsFormatOf({ path: 'files/paper.pdf', mime: 'application/pdf' })).toBe('pdf');
    expect(vfsFormatOf({ path: 'files/合同.docx', mime: 'application/octet-stream' })).toBe('word');
  });

  it('图片按 MIME 或扩展名', () => {
    expect(vfsFormatOf({ path: 'files/shot.png', mime: 'image/png' })).toBe('image');
    expect(vfsFormatOf({ path: 'files/icon', mime: 'image/svg+xml' })).toBe('image');
  });

  it('JSON 和网页分开', () => {
    expect(vfsFormatOf({ path: 'files/peppa.excalidraw', mime: 'application/json' })).toBe('json');
    expect(vfsFormatOf({ path: 'files/page.html', mime: 'text/html' })).toBe('web');
  });

  it('认不出的格式归其他，不猜成文字', () => {
    expect(vfsFormatOf({ path: 'files/archive.zip', mime: 'application/zip' })).toBe('other');
    expect(vfsFormatOf({ path: 'files/blob', mime: 'application/octet-stream' })).toBe('other');
  });

  it('mime 带参数也能分', () => {
    expect(vfsFormatOf({ path: 'files/a.md', mime: 'text/markdown; charset=utf-8' })).toBe(
      'markdown',
    );
  });
});
