import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { getPdfInfo, htmlToMarkdown, transformScreenshot } from '@/lib/page/offscreen';
import { OFFSCREEN_CROP_MESSAGE, OFFSCREEN_PING } from '@/lib/page/offscreen-protocol';
import { processScreenshot } from '@/lib/page/screenshot';

const { sendMessage, getContexts, createDocument, closeDocument } = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  getContexts: vi.fn(),
  createDocument: vi.fn(),
  closeDocument: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: { runtime: { sendMessage, getContexts }, offscreen: { createDocument, closeDocument } },
}));

const missing = new Error('Receiving end does not exist.');
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  getContexts.mockResolvedValue([{}]);
  createDocument.mockResolvedValue(undefined);
  closeDocument.mockResolvedValue(undefined);
  sendMessage.mockImplementation(async ({ type }) =>
    type === OFFSCREEN_PING
      ? { ready: true }
      : { ok: true, markdown: '正文', info: { pageCount: 3 } },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('离屏文档就绪与恢复', () => {
  it('并发初始化只创建一次，监听器挂好后再发送转换和 PDF 请求', async () => {
    getContexts.mockResolvedValue([]);
    sendMessage.mockRejectedValueOnce(missing).mockResolvedValueOnce(undefined);
    const reads = Promise.all([htmlToMarkdown('a'), getPdfInfo({ key: 'test' })]);
    await vi.runAllTimersAsync();
    expect(await reads).toEqual(['正文', { pageCount: 3 }]);
    expect(sendMessage.mock.calls.slice(0, 3).every(([m]) => m.type === OFFSCREEN_PING)).toBe(true);
    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(closeDocument).not.toHaveBeenCalled();
  });

  it('旧文档持续无响应时只重建一次，仍失败时给出具体阶段', async () => {
    sendMessage.mockRejectedValue(missing);
    const checked = expect(htmlToMarkdown('body')).rejects.toThrow('握手失败');
    await vi.runAllTimersAsync();
    await checked;
    expect(closeDocument).toHaveBeenCalledTimes(1);
    expect(createDocument).toHaveBeenCalledTimes(1);
  });

  it('缺少 getContexts 时仍可重建无响应的旧文档', async () => {
    const runtime = browser.runtime as { getContexts?: unknown };
    const original = runtime.getContexts;
    try {
      runtime.getContexts = undefined;
      createDocument.mockRejectedValueOnce(new Error('only a single offscreen document'));
      for (let i = 0; i < 6; i++) sendMessage.mockRejectedValueOnce(missing);
      const read = htmlToMarkdown('a');
      await vi.runAllTimersAsync();
      expect(await read).toBe('正文');
      expect(closeDocument).toHaveBeenCalledTimes(1);
    } finally {
      runtime.getContexts = original;
    }
  });

  it('握手后断开可恢复，业务错误不重试', async () => {
    sendMessage.mockResolvedValueOnce({ ready: true }).mockRejectedValueOnce(missing);
    expect(await htmlToMarkdown('body')).toBe('正文');
    sendMessage
      .mockResolvedValueOnce({ ready: true })
      .mockResolvedValueOnce({ ok: false, error: '内容错误' });
    await expect(htmlToMarkdown('body')).rejects.toThrow('内容错误');
    expect(sendMessage).toHaveBeenCalledTimes(6);
  });

  it('其他任务执行期间不重建文档', async () => {
    let finish!: () => void;
    sendMessage.mockResolvedValueOnce({ ready: true }).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ok: true, markdown: 'ok' });
        }),
    );
    const pending = htmlToMarkdown('a');
    await vi.advanceTimersByTimeAsync(0);
    sendMessage.mockRejectedValue(missing);
    const checked = expect(htmlToMarkdown('b')).rejects.toThrow('握手失败');
    await vi.advanceTimersByTimeAsync(3000);
    await checked;
    expect(closeDocument).not.toHaveBeenCalled();
    finish();
    expect(await pending).toBe('ok');
  });
});

describe('截图处理', () => {
  it('复用尺寸合规的整屏 JPEG，局部截图不得退回原图', async () => {
    const dataUrl = 'data:image/jpeg;base64,YQ==';
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', async () => ({ width: 800, height: 600, close }));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return null;
        }
      },
    );
    vi.stubGlobal('fetch', async () => ({ blob: async () => new Blob() }));
    expect(await transformScreenshot(dataUrl, null, 0.7, 1280)).toEqual({
      dataUrl,
      width: 800,
      height: 600,
    });
    expect(sendMessage).not.toHaveBeenCalled();
    sendMessage
      .mockResolvedValueOnce({ ready: true })
      .mockResolvedValueOnce({ ok: false, error: '裁剪失败' });
    const crop = { x: 10, y: 15, width: 50, height: 40 };
    await expect(transformScreenshot(dataUrl, crop)).rejects.toThrow('裁剪失败');
    expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ crop }));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('后台直接裁剪大图输出 JPEG，不经过离屏消息', async () => {
    vi.useRealTimers();
    const drawImage = vi.fn();
    vi.stubGlobal('fetch', async () => ({ blob: async () => new Blob() }));
    vi.stubGlobal('createImageBitmap', async () => ({ width: 3000, height: 1500, close: vi.fn() }));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { drawImage };
        }
        async convertToBlob({ type }: { type: string }) {
          return new Blob(['a'], { type });
        }
      },
    );
    const result = await transformScreenshot(
      'data:image/jpeg;base64,Yg==',
      { x: 100, y: 50, width: 2560, height: 1000 },
      0.7,
      1280,
    );
    expect(result).toEqual({ dataUrl: 'data:image/jpeg;base64,YQ==', width: 1280, height: 500 });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 100, 50, 2560, 1000, 0, 0, 1280, 500);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('裁剪后按最长边等比缩放', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 3000, height: 1500, close: vi.fn() }));
    vi.stubGlobal('fetch', async () => ({ blob: async () => new Blob() }));
    const drawImage = vi.fn();
    const canvas = {
      getContext: () => ({ drawImage }),
      toDataURL: () => 'cropped',
    } as unknown as HTMLCanvasElement;
    const result = await processScreenshot(
      {
        type: OFFSCREEN_CROP_MESSAGE,
        dataUrl: 'image',
        maxDimension: 1280,
        crop: { x: 10, y: 20, width: 2560, height: 800 },
      },
      canvas,
    );
    expect(result).toEqual({ dataUrl: 'cropped', width: 1280, height: 400 });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 10, 20, 2560, 800, 0, 0, 1280, 400);
  });
});
