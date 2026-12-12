import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { AgentSession } from '@/lib/agent/session';
import { getPdfInfo } from '@/lib/page/offscreen';
import { readBinaryFile, statFile } from '@/lib/vfs/store';

vi.mock('@/lib/page/offscreen', () => ({
  getPdfInfo: vi.fn(),
  getPdfText: vi.fn(),
  searchPdf: vi.fn(),
}));

interface Internals {
  sessionId: string | null;
  storeUserFiles(
    files: { name: string; mimeType: string; size: number; data: string }[],
  ): Promise<{ path: string; mime: string; pages?: number; bytes: number }[]>;
  describeUserFiles(files: { path: string; mime: string; bytes: number; pages?: number }[]): string;
}

function internalsOf(session: AgentSession): Internals {
  return session as unknown as Internals;
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.mocked(getPdfInfo).mockReset();
});

describe('用户上传的 PDF 落进会话文件', () => {
  it('字节写进 files/uploads，模型只拿路径和页数', async () => {
    const session = new AgentSession(() => {});
    const internals = internalsOf(session);
    internals.sessionId = 'sess-upload';
    vi.mocked(getPdfInfo).mockResolvedValue({
      pageCount: 12,
      outline: [],
      outlineTruncated: false,
    });

    const stored = await internals.storeUserFiles([
      {
        name: '大兴安岭.pdf',
        mimeType: 'application/pdf',
        size: 8,
        data: 'JVBERi0xLjQK',
      },
    ]);

    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ path: 'files/uploads/大兴安岭.pdf', pages: 12 });
    expect(getPdfInfo).toHaveBeenCalledWith({
      data: 'JVBERi0xLjQK',
      key: 'vfs:sess-upload:files/uploads/大兴安岭.pdf',
    });

    const file = await statFile('sess-upload', 'files/uploads/大兴安岭.pdf');
    expect(file).toMatchObject({ kind: 'binary', mime: 'application/pdf' });
    const bytes = await readBinaryFile('sess-upload', 'files/uploads/大兴安岭.pdf');
    expect(bytes?.data).toBe('JVBERi0xLjQK');
  });

  it('预读页数失败也照样存下来，并在提示里说明页数未知', async () => {
    const session = new AgentSession(() => {});
    const internals = internalsOf(session);
    internals.sessionId = 'sess-upload-2';
    vi.mocked(getPdfInfo).mockRejectedValue(new Error('扫描件'));

    const stored = await internals.storeUserFiles([
      { name: '扫描.pdf', mimeType: 'application/pdf', size: 8, data: 'JVBERi0xLjQK' },
    ]);

    expect(stored[0]).toMatchObject({ path: 'files/uploads/扫描.pdf' });
    expect(stored[0]?.pages).toBeUndefined();
    const hint = internals.describeUserFiles(stored);
    expect(hint).toContain('页数未读到');
    expect(hint).toContain('pdf');
  });
});
