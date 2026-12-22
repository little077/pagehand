import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type Browser, browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { addGrant, loadGrants, parseGrantKeys, removeGrant } from '@/lib/agent/grants';
import type { InteractionAnswer, InteractionBridge } from '@/lib/agent/interactions';
import { evaluateToolGate, TOOL_GATES } from '@/lib/agent/permission-gate';
import {
  assertToolTarget,
  clearToolTargets,
  type ToolTarget,
  toolTargetOfTab,
} from '@/lib/agent/tool-targets';

function tab(overrides: Partial<Browser.tabs.Tab> = {}): Browser.tabs.Tab {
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

function mockLastFocused(windowId: number): void {
  vi.spyOn(browser.windows, 'getLastFocused').mockResolvedValue({ id: windowId } as never);
}

async function clearGrants(): Promise<void> {
  for (const key of parseGrantKeys(await loadGrants())) {
    await removeGrant(key);
  }
}

beforeEach(async () => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  clearToolTargets();
  await clearGrants();
});

describe('read_tab 授权', () => {
  it('当前活动且窗口已聚焦：不询问，绑定目标', async () => {
    const active = tab({ active: true, windowId: 1 });
    mockTab(active);
    mockLastFocused(1);

    const resolution = await resolveGate('read_tab', { tab_id: 5 });

    expect(resolution.requirement).toBeNull();
    expect(resolution.target).toEqual(toolTargetOfTab(active));
  });

  it('后台标签页：要求授权，并给出站点级 grant', async () => {
    const background = tab({ active: false, windowId: 1 });
    mockTab(background);
    mockLastFocused(1);

    const resolution = await resolveGate('read_tab', { tab_id: 5 });

    expect(resolution.requirement).toMatchObject({
      grant: { origin: 'https://www.baidu.com', toolName: 'read_tab' },
    });
    expect(resolution.requirement?.title).toContain('百度');
    expect(resolution.target).toEqual(toolTargetOfTab(background));
  });

  it('标签页在别的窗口且不是最后聚焦窗口：仍然要求授权', async () => {
    mockTab(tab({ active: true, windowId: 2 }));
    mockLastFocused(1);

    expect((await resolveGate('read_tab', { tab_id: 5 })).requirement).not.toBeNull();
  });

  it('不带 tab_id 时不绑定后台读取目标', async () => {
    expect(await resolveGate('read_tab', {})).toEqual({ requirement: null, target: null });
  });
});

function bridge(answer: InteractionAnswer): InteractionBridge {
  return { request: vi.fn().mockResolvedValue(answer) } as unknown as InteractionBridge;
}

describe('read_tab 授权决策', () => {
  it('已有同一站点授权时直接放行，不再弹卡', async () => {
    mockTab(tab());
    mockLastFocused(1);
    await addGrant({ origin: 'https://www.baidu.com', toolName: 'read_tab' });
    const request = vi.fn();

    const result = await evaluateToolGate(
      { toolName: 'read_tab', toolCallId: 'call-granted', args: { tab_id: 5 } },
      { request } as unknown as InteractionBridge,
    );

    expect(result).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it('用户选择「始终允许」后写入授权', async () => {
    mockTab(tab());
    mockLastFocused(1);

    await evaluateToolGate(
      { toolName: 'read_tab', toolCallId: 'call-always', args: { tab_id: 5 } },
      bridge({ status: 'answered', always: true }),
    );

    expect(await loadGrants()).toContain('https://www.baidu.com::read_tab');
  });

  it('用户拒绝时拦住并终止本轮', async () => {
    mockTab(tab());
    mockLastFocused(1);

    const result = await evaluateToolGate(
      { toolName: 'read_tab', toolCallId: 'call-denied', args: { tab_id: 5 } },
      bridge({ status: 'denied' }),
    );

    expect(result).toMatchObject({ block: true, terminate: true });
  });
});

describe('pdf 授权与目标绑定', () => {
  const call = { toolName: 'pdf', toolCallId: 'pdf-1', args: { action: 'read', tab_id: 5 } };
  const grant = { origin: 'https://example.com', toolName: 'pdf' };
  const background = tab({ url: 'https://example.com/guide.pdf' });

  it('其他窗口的活动 PDF 仍需要确认并绑定目标', async () => {
    const target = { ...background, active: true, windowId: 2 };
    mockTab(target);
    mockLastFocused(1);
    const resolution = await resolveGate('pdf', call.args);
    expect(resolution.requirement?.grant).toEqual(grant);
    expect(resolution.target).toEqual(toolTargetOfTab(target));
  });

  it('网页授权不覆盖 PDF，仅本次允许不自动放行下次读取', async () => {
    mockTab(background);
    const webGrant = { ...grant, toolName: 'read_tab' };
    await addGrant(webGrant);
    const once = bridge({ status: 'answered' });
    await evaluateToolGate(call, once);
    expect(assertToolTarget(call.toolCallId, 'pdf', targetOf(background))).toBeNull();
    await evaluateToolGate({ ...call, toolCallId: 'pdf-2' }, once);
    expect(once.request).toHaveBeenCalledTimes(2);
    expect(parseGrantKeys(await loadGrants())).toEqual([webGrant]);
  });

  it('始终允许只覆盖同站点的 PDF，撤销后再次确认', async () => {
    mockTab(background);
    await evaluateToolGate(call, bridge({ status: 'answered', always: true }));
    expect(parseGrantKeys(await loadGrants())).toEqual([grant]);
    const deny = bridge({ status: 'denied' });
    await evaluateToolGate({ ...call, toolCallId: 'pdf-2' }, deny);
    expect(deny.request).not.toHaveBeenCalled();
    expect(assertToolTarget('pdf-2', 'pdf', targetOf(background))).toBeNull();
    await removeGrant(grant);
    await evaluateToolGate({ ...call, toolCallId: 'pdf-3' }, deny);
    expect(deny.request).toHaveBeenCalledOnce();
  });

  it('后台本地 PDF 只允许单次确认，不持久化所有本地文件的权限', async () => {
    mockTab(tab({ url: 'file:///docs/guide.pdf' }));
    const resolution = await resolveGate('pdf', call.args);
    expect(resolution.requirement).toMatchObject({ grant: null });
  });

  it('会话文件不申请标签页授权，混用两种来源交给工具报错', async () => {
    mockTab(background);
    for (const tab_id of [undefined, 5]) {
      expect(await resolveGate('pdf', { path: 'files/guide.pdf', tab_id })).toEqual({
        requirement: null,
        target: null,
      });
    }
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
  it('读取当前页、点击和打开标签页都不会请求用户决策', async () => {
    const current = tab({ active: true, id: 9 });
    mockActiveTab(current);
    mockTab(current);
    mockLastFocused(1);
    const request = vi.fn();
    const bridge = { request } as unknown as InteractionBridge;

    await evaluateToolGate(
      { toolName: 'interact', toolCallId: 'call-click', args: { action: 'click' } },
      bridge,
    );
    await evaluateToolGate(
      { toolName: 'read_tab', toolCallId: 'call-read', args: { tab_id: 9 } },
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
