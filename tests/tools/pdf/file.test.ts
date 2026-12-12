import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPdfInfo } from '@/lib/page/offscreen';
import { pdfTool } from '@/lib/tools/pdf';
import { currentReadScope, setReadScope } from '@/lib/tools/runtime';
import { listFiles, readBinaryFile, statFile } from '@/lib/vfs/store';
import type { VfsFileInfo } from '@/lib/vfs/types';

vi.mock('@/lib/page/offscreen', () => ({
  getPdfInfo: vi.fn(),
  getPdfText: vi.fn(),
  searchPdf: vi.fn(),
}));

vi.mock('@/lib/vfs/store', () => ({
  statFile: vi.fn(),
  listFiles: vi.fn(),
  readBinaryFile: vi.fn(),
}));

function fileInfo(overrides: Partial<VfsFileInfo> = {}): VfsFileInfo {
  return {
    path: 'files/uploads/合同.pdf',
    mime: 'application/pdf',
    bytes: 4,
    kind: 'binary',
    source: 'upload',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  setReadScope('sess-1');
  vi.mocked(getPdfInfo).mockResolvedValue({
    pageCount: 3,
    outline: [],
    outlineTruncated: false,
  });
});

describe('pdf 读取会话文件', () => {
  it('把文件字节交给离屏文档，不再走标签页', async () => {
    vi.mocked(statFile).mockResolvedValue(fileInfo());
    vi.mocked(readBinaryFile).mockResolvedValue({
      info: fileInfo(),
      data: 'JVBERi0xLjQ=',
    });

    const result = await pdfTool.execute('call-1', {
      action: 'info',
      path: 'files/uploads/合同.pdf',
    });

    expect(result.isError).not.toBe(true);
    expect(getPdfInfo).toHaveBeenCalledWith({
      data: 'JVBERi0xLjQ=',
      key: `vfs:${currentReadScope()}:files/uploads/合同.pdf`,
    });
    expect(result.details).toMatchObject({
      action: 'info',
      pageCount: 3,
      path: 'files/uploads/合同.pdf',
    });
  });

  it('文件不存在时给出可行动的下一步，并列出已有 PDF', async () => {
    vi.mocked(statFile).mockResolvedValue(null);
    vi.mocked(listFiles).mockResolvedValue([
      fileInfo({ path: 'files/uploads/报告.pdf' }),
      fileInfo({ path: 'files/report.md', mime: 'text/markdown', kind: 'text' }),
    ]);

    const result = await pdfTool.execute('call-2', {
      action: 'info',
      path: 'files/uploads/合同.pdf',
    });

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'not_found' });
    expect(getPdfInfo).not.toHaveBeenCalled();
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    expect(text).toContain('files/uploads/报告.pdf');
  });

  it('文本文件引导去 read_file，不解析', async () => {
    vi.mocked(statFile).mockResolvedValue(
      fileInfo({ path: 'files/攻略.md', mime: 'text/markdown', kind: 'text' }),
    );

    const result = await pdfTool.execute('call-3', { action: 'read', path: 'files/攻略.md' });

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'not_binary' });
    expect(getPdfInfo).not.toHaveBeenCalled();
  });

  it('path 和 tab_id 同时给时拒绝执行', async () => {
    const result = await pdfTool.execute('call-4', {
      action: 'info',
      path: 'files/uploads/合同.pdf',
      tab_id: 5,
    });

    expect(result.isError).toBe(true);
    expect(statFile).not.toHaveBeenCalled();
  });
});
