import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type Browser, browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { InteractionBridge } from '@/lib/agent/interactions';
import { evaluateToolGate, TOOL_GATES } from '@/lib/agent/permission-gate';
import { clearToolTargets, toolTargetOfTab } from '@/lib/agent/tool-targets';

function tab(overrides: Partial<Browser.tabs.Tab> = {}): Browser.tabs.Tab {
  return {
    id: 7,
    windowId: 1,
    active: false,
    title: '示例页面',
    url: 'https://example.com/',
    ...overrides,
  } as Browser.tabs.Tab;
}

async function resolveTabGate(args: unknown) {
  const gate = TOOL_GATES.find((candidate) => candidate.toolName === 'tab');
  if (!gate) throw new Error('missing tab gate');
  return gate.resolve(args);
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  clearToolTargets();
});

describe('tab 目标绑定', () => {
  it('打开新标签页不弹确认', async () => {
    expect(await resolveTabGate({ action: 'open', url: 'https://example.com/' })).toEqual({
      requirement: null,
      target: null,
    });
  });

  it('非法打开地址不绑定目标，交给工具返回错误', async () => {
    expect(await resolveTabGate({ action: 'open', url: 'javascript:alert(1)' })).toEqual({
      requirement: null,
      target: null,
    });
  });

  it('刷新不弹确认，但绑定目标标签页', async () => {
    const target = tab();
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(target as never);

    const resolution = await resolveTabGate({ action: 'reload', tab_id: 7 });

    expect(resolution.requirement).toBeNull();
    expect(resolution.target).toEqual(toolTargetOfTab(target));
  });

  it.each([{ windowId: 1 }, { windowId: 2 }])(
    '同窗口和跨窗口切换都不弹确认，但绑定目标：%j',
    async (state) => {
      const target = tab(state);
      vi.spyOn(browser.tabs, 'get').mockResolvedValue(target as never);

      const resolution = await resolveTabGate({ action: 'switch', tab_id: 7 });

      expect(resolution.requirement).toBeNull();
      expect(resolution.target).toEqual(toolTargetOfTab(target));
    },
  );

  it('普通 tab 动作不会请求用户决策', async () => {
    const target = tab();
    vi.spyOn(browser.tabs, 'get').mockResolvedValue(target as never);
    const request = vi.fn();
    const bridge = { request } as unknown as InteractionBridge;

    await evaluateToolGate(
      { toolName: 'tab', toolCallId: 'call-reload', args: { action: 'reload', tab_id: 7 } },
      bridge,
    );
    await evaluateToolGate(
      { toolName: 'tab', toolCallId: 'call-open', args: { action: 'open', url: target.url } },
      bridge,
    );

    expect(request).not.toHaveBeenCalled();
  });
});
