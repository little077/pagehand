import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type Browser, browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { InteractionBridge } from '@/lib/agent/interactions';
import { evaluateToolGate, TOOL_GATES } from '@/lib/agent/permission-gate';
import {
  assertToolTarget,
  clearToolTargets,
  type ToolTarget,
  toolTargetOfTab,
} from '@/lib/agent/tool-targets';

function tab(overrides: Partial<Browser.tabs.Tab>): Browser.tabs.Tab {
  return {
    id: 5,
    windowId: 1,
    active: false,
    title: '百度一下，你就知道',
    url: 'https://www.baidu.com/',
    ...overrides,
  } as Browser.tabs.Tab;
}

function mockTab(value: Browser.tabs.Tab): void {
  vi.spyOn(browser.tabs, 'get').mockResolvedValue(value as never);
}

function mockActiveTab(value: Browser.tabs.Tab): void {
  vi.spyOn(browser.tabs, 'query').mockResolvedValue([value] as never);
}

function targetOf(value: Browser.tabs.Tab): ToolTarget {
  const target = toolTargetOfTab(value);
  if (!target) throw new Error('expected a tool target');
  return target;
}

async function resolveGate(toolName: string, args: unknown) {
  const gate = TOOL_GATES.find((candidate) => candidate.toolName === toolName);
  if (!gate) throw new Error(`missing gate: ${toolName}`);
  return gate.resolve(args);
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  clearToolTargets();
});

describe('read_tab 目标绑定', () => {
  it.each([
    { active: true, windowId: 1 },
    { active: false, windowId: 1 },
    { active: true, windowId: 2 },
  ])('普通读取不弹确认，但绑定目标：%j', async (state) => {
    const target = tab(state);
    mockTab(target);

    const resolution = await resolveGate('read_tab', { tab_id: 5 });

    expect(resolution.requirement).toBeNull();
    expect(resolution.target).toEqual(toolTargetOfTab(target));
  });

  it('不带 tab_id 时不绑定后台读取目标', async () => {
    expect(await resolveGate('read_tab', {})).toEqual({ requirement: null, target: null });
  });
});

describe('pdf 目标绑定', () => {
  it.each([
    { active: true, windowId: 1 },
    { active: false, windowId: 2 },
  ])('普通读取不弹确认，但绑定目标：%j', async (state) => {
    const target = tab({ ...state, url: 'https://example.com/guide.pdf' });
    mockTab(target);

    const resolution = await resolveGate('pdf', { action: 'read', tab_id: 5 });

    expect(resolution.requirement).toBeNull();
    expect(resolution.target).toEqual(toolTargetOfTab(target));
  });

  it('省略 tab_id 读取当前 PDF 时不绑定目标', async () => {
    expect(await resolveGate('pdf', { action: 'info' })).toEqual({
      requirement: null,
      target: null,
    });
  });
});

describe('interact 目标绑定', () => {
  it.each(['click', 'fill', 'type', 'press', 'select', 'check', 'uncheck', 'hover'])(
    '普通页面操作不弹确认，但绑定目标：%s',
    async (action) => {
      const current = tab({ active: true, id: 9 });
      mockActiveTab(current);

      const resolution = await resolveGate('interact', { action });

      expect(resolution.requirement).toBeNull();
      expect(resolution.target).toEqual(toolTargetOfTab(current));
    },
  );

  it('scroll / wait_for 不绑定写操作目标', async () => {
    mockActiveTab(tab({ active: true, id: 9 }));

    expect(await resolveGate('interact', { action: 'scroll' })).toEqual({
      requirement: null,
      target: null,
    });
    expect(await resolveGate('interact', { action: 'wait_for' })).toEqual({
      requirement: null,
      target: null,
    });
  });

  it('没有活动标签页或不是普通网页时不绑定目标', async () => {
    vi.spyOn(browser.tabs, 'query').mockResolvedValue([] as never);
    expect(await resolveGate('interact', { action: 'click' })).toEqual({
      requirement: null,
      target: null,
    });

    mockActiveTab(tab({ active: true, id: 10, url: 'chrome://settings' }));
    expect(await resolveGate('interact', { action: 'click' })).toEqual({
      requirement: null,
      target: null,
    });
  });
});

describe('普通动作不弹权限卡', () => {
  it('读取、点击和打开标签页都不会请求用户决策', async () => {
    const current = tab({ active: true, id: 9 });
    mockActiveTab(current);
    mockTab(current);
    const request = vi.fn();
    const bridge = { request } as unknown as InteractionBridge;

    await evaluateToolGate(
      { toolName: 'interact', toolCallId: 'call-click', args: { action: 'click' } },
      bridge,
    );
    await evaluateToolGate(
      { toolName: 'read_tab', toolCallId: 'call-read', args: { tab_id: 5 } },
      bridge,
    );
    await evaluateToolGate(
      { toolName: 'tab', toolCallId: 'call-open', args: { action: 'open', url: current.url } },
      bridge,
    );

    expect(request).not.toHaveBeenCalled();
  });
});

describe('授权目标绑定', () => {
  it('普通动作仍只允许同一标签页、窗口和站点，换工具也会失败', async () => {
    const targetTab = tab({ active: true, id: 9, windowId: 1 });
    mockActiveTab(targetTab);
    const bridge = { request: vi.fn() } as unknown as InteractionBridge;

    await evaluateToolGate(
      { toolName: 'interact', toolCallId: 'call-1', args: { action: 'click' } },
      bridge,
    );

    expect(assertToolTarget('call-1', 'interact', targetOf(targetTab))).toBeNull();
    expect(assertToolTarget('call-1', 'interact', targetOf(tab({ active: true, id: 10 })))).toBe(
      'permission_target_mismatch',
    );
    expect(
      assertToolTarget(
        'call-1',
        'interact',
        targetOf(tab({ active: true, id: 9, url: 'https://example.com/' })),
      ),
    ).toBe('permission_target_mismatch');
    expect(
      assertToolTarget('call-1', 'interact', targetOf(tab({ active: true, id: 9, windowId: 2 }))),
    ).toBe('permission_target_mismatch');
    expect(assertToolTarget('call-1', 'read_tab', targetOf(targetTab))).toBe(
      'permission_target_missing',
    );
  });
});
