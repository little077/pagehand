import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InteractPageResult } from '@/lib/page/interact';
import { sendPointer } from '@/lib/tools/native-pointer';

const mocks = vi.hoisted(() => ({
  attach: vi.fn(),
  detach: vi.fn(),
  sendCommand: vi.fn(),
  query: vi.fn(),
}));
vi.mock('wxt/browser', () => ({ browser: { debugger: mocks, tabs: { query: mocks.query } } }));
const url = 'https://example.org/';
const target = { ref: 'e3', tag: 'button', role: 'button', label: 'Show', selector: '#button' };
const measure = async () =>
  ({
    ok: true,
    target,
    frame_url: url,
    details: { point: { x: 42, y: 50 } },
  }) as unknown as InteractPageResult;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.query.mockResolvedValue([{ id: 5, url }]);
  mocks.detach.mockResolvedValue(undefined);
});
describe('原生输入', () => {
  it('悬停只移动鼠标并释放调试连接', async () => {
    await sendPointer(5, url, 'hover', target, measure);
    expect(mocks.sendCommand).toHaveBeenCalledExactlyOnceWith(
      { tabId: 5 },
      'Input.dispatchMouseEvent',
      { type: 'mouseMoved', x: 42, y: 50 },
    );
    expect(mocks.detach).toHaveBeenCalledOnce();
  });
  it('点击先移动、复测再按下释放', async () => {
    const fn = vi.fn(measure);
    await sendPointer(5, url, 'click', target, fn);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(mocks.sendCommand.mock.calls.map((call) => call[2].type)).toEqual([
      'mouseMoved',
      'mousePressed',
      'mouseReleased',
    ]);
    expect(mocks.detach).toHaveBeenCalledOnce();
  });
  it('移动后切换标签页，禁止继续按下', async () => {
    mocks.sendCommand.mockImplementation(() => mocks.query.mockResolvedValue([{ id: 55, url }]));
    await expect(sendPointer(5, url, 'click', target, measure)).rejects.toThrow('切换');
    expect(mocks.sendCommand).toHaveBeenCalledOnce();
    expect(mocks.detach).toHaveBeenCalledOnce();
  });
  it('目标变化或取消不发送任何输入', async () => {
    await expect(
      sendPointer(5, url, 'hover', { ...target, label: 'Other' }, measure),
    ).rejects.toThrow('变化');
    await expect(
      sendPointer(5, url, 'hover', target, measure, AbortSignal.abort()),
    ).rejects.toThrow('取消');
    expect(mocks.sendCommand).not.toHaveBeenCalled();
    expect(mocks.detach).toHaveBeenCalledOnce();
  });
});
