import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type Browser, browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { InteractionBridge } from '@/lib/agent/interactions';
import { evaluateToolGate } from '@/lib/agent/permission-gate';
import { clearToolTargets } from '@/lib/agent/tool-targets';
import { getPdfInfo, getPdfText, searchPdf } from '@/lib/page/offscreen';
import { pdfTool } from '@/lib/tools/pdf';

vi.mock('@/lib/page/offscreen', () => ({
  getPdfInfo: vi.fn(),
  getPdfText: vi.fn(),
  searchPdf: vi.fn(),
}));

function tab(overrides: Partial<Browser.tabs.Tab> = {}): Browser.tabs.Tab {
  return {
    id: 5,
    windowId: 1,
    active: false,
    title: 'guide.pdf',
    url: 'https://a.example/guide.pdf',
    ...overrides,
  } as Browser.tabs.Tab;
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  vi.mocked(getPdfInfo).mockReset();
  vi.mocked(getPdfText).mockReset();
  vi.mocked(searchPdf).mockReset();
  clearToolTargets();
});

describe('pdf 目标绑定', () => {
  it('当前 PDF 不弹确认，显式 tab_id 仍绑定后执行', async () => {
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(tab({ active: true }) as never);
    vi.spyOn(browser.windows, 'getLastFocused').mockResolvedValue({ id: 1 } as never);
    vi.mocked(getPdfInfo).mockResolvedValue({
      pageCount: 2,
      outline: [],
      outlineTruncated: false,
    });
    const bridge = { request: vi.fn() } as unknown as InteractionBridge;

    await evaluateToolGate(
      { toolName: 'pdf', toolCallId: 'call-current', args: { action: 'info', tab_id: 5 } },
      bridge,
    );
    const result = await pdfTool.execute('call-current', { action: 'info', tab_id: 5 }, undefined);

    expect(bridge.request).not.toHaveBeenCalled();
    expect(result.isError).not.toBe(true);
    expect(getPdfInfo).toHaveBeenCalledWith({ url: 'https://a.example/guide.pdf' });
  });

  it('后台 PDF 在用户确认后才可以解析原文档', async () => {
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(tab() as never);
    const open = vi.fn(() => 'card');
    const bridge = new InteractionBridge({ open, settle: vi.fn() });
    const args = { action: 'info' as const, tab_id: 5 };
    const pending = evaluateToolGate({ toolName: 'pdf', toolCallId: 'once', args }, bridge);
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    const early = await pdfTool.execute('once', args, undefined);
    expect(early.details).toMatchObject({ code: 'permission_target_missing' });
    expect(getPdfInfo).not.toHaveBeenCalled();

    bridge.respond('once', { status: 'answered' });
    expect(await pending).toBeUndefined();
    vi.mocked(getPdfInfo).mockResolvedValue({ pageCount: 2, outline: [], outlineTruncated: false });
    const result = await pdfTool.execute('once', args, undefined);
    expect(result.isError).not.toBe(true);
    expect(getPdfInfo).toHaveBeenCalledExactlyOnceWith({ url: 'https://a.example/guide.pdf' });
  });

  it('授权期间后台标签页关闭时不读取 PDF', async () => {
    vi.spyOn(browser.tabs, 'get')
      .mockResolvedValueOnce(tab() as never)
      .mockRejectedValueOnce(new Error('Tab closed'));
    const request = vi.fn().mockResolvedValue({ status: 'answered' });
    const args = { action: 'info' as const, tab_id: 5 };
    await evaluateToolGate({ toolName: 'pdf', toolCallId: 'closed', args }, {
      request,
    } as unknown as InteractionBridge);
    expect(request).toHaveBeenCalledOnce();
    const result = await pdfTool.execute('closed', args, undefined);
    expect(result.isError).toBe(true);
    expect(getPdfInfo).not.toHaveBeenCalled();
  });

  it.each([
    ['info', 'denied'],
    ['read', 'dismissed'],
    ['search', 'cancelled'],
  ] as const)('后台 PDF %s 未获授权（%s）时终止，任何解析都不执行', async (action, status) => {
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(tab() as never);
    const request = vi.fn().mockResolvedValue({ status });
    const args = { action, tab_id: 5, query: 'guide' };
    const decision = await evaluateToolGate({ toolName: 'pdf', toolCallId: 'blocked', args }, {
      request,
    } as unknown as InteractionBridge);
    expect(request).toHaveBeenCalledOnce();
    expect(decision).toMatchObject({ block: true, terminate: true });

    // 即使调用方误入执行路径，也不应取得读取目标。
    const result = await pdfTool.execute('blocked', args, undefined);
    expect(result.details).toMatchObject({ code: 'permission_target_missing' });
    expect(getPdfInfo).not.toHaveBeenCalled();
    expect(getPdfText).not.toHaveBeenCalled();
    expect(searchPdf).not.toHaveBeenCalled();
  });

  it.each([
    'https://b.example/guide.pdf',
    'https://a.example/other.pdf',
    'https://a.example/guide.pdf?version=2',
  ])('后台 PDF 确认期间地址变为 %s，阻止读取', async (url) => {
    vi.spyOn(browser.tabs, 'get')
      .mockResolvedValueOnce(tab() as never)
      .mockResolvedValueOnce(tab({ url }) as never);
    const request = vi.fn().mockResolvedValue({ status: 'answered', always: false });
    await evaluateToolGate(
      { toolName: 'pdf', toolCallId: 'call-race', args: { action: 'info', tab_id: 5 } },
      { request } as unknown as InteractionBridge,
    );
    expect(request).toHaveBeenCalledOnce();
    const result = await pdfTool.execute('call-race', { action: 'info', tab_id: 5 }, undefined);

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'permission_target_mismatch' });
    expect(getPdfInfo).not.toHaveBeenCalled();
  });
});
