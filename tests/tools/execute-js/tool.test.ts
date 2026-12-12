import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InteractionBridge } from '@/lib/agent/interactions';
import { evaluateToolGate, TOOL_GATES } from '@/lib/agent/permission-gate';
import { clearToolTargets } from '@/lib/agent/tool-targets';
import { executeJsTool } from '@/lib/tools/execute-js';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  get: vi.fn(),
  executeScript: vi.fn(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    tabs: { query: mocks.query, get: mocks.get },
    scripting: { executeScript: mocks.executeScript },
  },
}));

function tab(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    windowId: 1,
    active: true,
    title: '示例页面',
    url: 'https://example.com/list',
    ...overrides,
  };
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  const first = result.content[0];
  return first?.type === 'text' ? (first.text ?? '') : '';
}

async function approveGate(toolCallId: string, args: Record<string, unknown>): Promise<void> {
  const bridge = {
    request: vi.fn().mockResolvedValue({ status: 'answered', always: false }),
  } as unknown as InteractionBridge;
  const result = await evaluateToolGate({ toolName: 'execute_js', toolCallId, args }, bridge);
  expect(result).toBeUndefined();
}

beforeEach(() => {
  mocks.query.mockReset();
  mocks.get.mockReset();
  mocks.executeScript.mockReset();
  mocks.query.mockResolvedValue([tab()]);
  clearToolTargets();
});

afterEach(() => {
  clearToolTargets();
  vi.useRealTimers();
});

describe('execute_js 工具契约', () => {
  it('有副作用、禁止 replay、顺序执行', () => {
    expect(executeJsTool.name).toBe('execute_js');
    expect(executeJsTool.replay).toBe('never');
    expect(executeJsTool.executionMode).toBe('sequential');
  });

  it('描述写清使用顺序与禁止场景', () => {
    expect(executeJsTool.description).toContain('read_page');
    expect(executeJsTool.description).toContain('会真实修改页面');
    expect(executeJsTool.description).toContain('不要用它做登录');
  });
});

describe('执行', () => {
  it('用户确认后执行，字符串结果原样返回', async () => {
    mocks.executeScript.mockResolvedValue([
      { result: { kind: 'value', text: '示例标题', chars: 4 } },
    ]);

    await approveGate('call-1', { code: 'return document.title' });
    const result = await executeJsTool.execute(
      'call-1',
      { code: 'return document.title', label: '读标题' },
      undefined,
    );

    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('示例标题');
    expect(result.details).toMatchObject({ tabId: 7, origin: 'https://example.com' });
    expect(mocks.executeScript).toHaveBeenCalledTimes(1);
    const injected = mocks.executeScript.mock.calls[0]?.[0] as {
      world: string;
      args: [string, number];
    };
    expect(injected.world).toBe('MAIN');
    expect(injected.args[0]).toBe('return document.title');
  });

  it('没有返回值时提示补 return', async () => {
    mocks.executeScript.mockResolvedValue([{ result: { kind: 'no_value' } }]);

    await approveGate('call-2', { code: 'console.log(1)' });
    const result = await executeJsTool.execute('call-2', { code: 'console.log(1)' }, undefined);

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('no_value');
    expect(textOf(result)).toContain('return');
  });

  it('超限时说明上限并劝收窄字段', async () => {
    mocks.executeScript.mockResolvedValue([{ result: { kind: 'too_large', chars: 300_000 } }]);

    await approveGate('call-3', { code: 'return document.documentElement.outerHTML' });
    const result = await executeJsTool.execute(
      'call-3',
      { code: 'return document.documentElement.outerHTML' },
      undefined,
    );

    expect(result.details.code).toBe('too_large');
    expect(textOf(result)).toContain('上限');
    expect(textOf(result)).toContain('收窄');
  });

  it('CSP 拦截时给出替代方案', async () => {
    mocks.executeScript.mockResolvedValue([{ result: { kind: 'csp_blocked' } }]);

    await approveGate('call-4', { code: 'return 1' });
    const result = await executeJsTool.execute('call-4', { code: 'return 1' }, undefined);

    expect(result.details.code).toBe('csp_blocked');
    expect(textOf(result)).toContain('read_page');
    expect(textOf(result)).toContain('collect');
  });

  it('超时只停止等待，并如实说明脚本可能仍在跑', async () => {
    await approveGate('call-5', { code: 'while(true){}' });
    vi.useFakeTimers();
    mocks.executeScript.mockReturnValue(new Promise(() => {}));

    const pending = executeJsTool.execute('call-5', { code: 'while(true){}' }, undefined);
    await vi.advanceTimersByTimeAsync(8_000);
    const result = await pending;

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('timeout');
    expect(textOf(result)).toContain('仍在页面里继续执行');
  });

  it('非 http 页面直接拒绝，不注入', async () => {
    mocks.query.mockResolvedValue([tab({ url: 'chrome://settings' })]);

    const result = await executeJsTool.execute('call-6', { code: 'return 1' }, undefined);

    expect(result.details.code).toBe('unsupported_page');
    expect(mocks.executeScript).not.toHaveBeenCalled();
  });
});

describe('目标绑定', () => {
  it('不弹确认，只把实际执行的标签页记下来', async () => {
    const gate = TOOL_GATES.find((item) => item.toolName === 'execute_js');
    const resolution = await gate?.resolve({ code: 'return 1', label: '读数量' });

    expect(resolution?.requirement).toBeNull();
    expect(resolution?.target?.tabId).toBe(7);
  });

  it('批准路径不请求任何用户输入', async () => {
    const bridge = {
      request: vi.fn(),
    } as unknown as InteractionBridge;
    const result = await evaluateToolGate(
      { toolName: 'execute_js', toolCallId: 'call-plain', args: { code: 'return 1' } },
      bridge,
    );
    expect(result).toBeUndefined();
    expect(bridge.request).not.toHaveBeenCalled();
  });
});
