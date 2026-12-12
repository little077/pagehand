import { describe, expect, it } from 'vitest';
import { exportFilename, exportFormats, fileExtension, fileTitle } from '@/lib/export/plan';

describe('导出格式决策', () => {
  it('文本文件总能导出 HTML 和 PDF', () => {
    expect(exportFormats('files/攻略.md', 'text')).toEqual(['xlsx', 'html', 'pdf']);
    expect(exportFormats('files/data.json', 'text')).toEqual(['xlsx', 'html', 'pdf']);
  });

  it('纯文本与无扩展名不给 Excel', () => {
    expect(exportFormats('files/notes.txt', 'text')).toEqual(['xlsx', 'html', 'pdf']);
    expect(exportFormats('files/README', 'text')).toEqual(['html', 'pdf']);
  });

  it('二进制不提供转换，只能原样下载', () => {
    expect(exportFormats('files/扫描件.pdf', 'binary')).toEqual([]);
    expect(exportFormats('files/photo.png', 'binary')).toEqual([]);
  });

  it('导出文件名换扩展名、保留中文', () => {
    expect(exportFilename('files/大兴安岭攻略.md', 'xlsx')).toBe('大兴安岭攻略.xlsx');
    expect(exportFilename('files/v1.2/final.md', 'html')).toBe('final.html');
    expect(exportFilename('files/noext', 'html')).toBe('noext.html');
  });

  it('扩展名与标题不受大小写和多级目录影响', () => {
    expect(fileExtension('files/a/b/Report.MD')).toBe('.md');
    expect(fileExtension('files/README')).toBe('');
    expect(fileTitle('files/a/b/Report.MD')).toBe('Report');
  });
});
