import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { describe, expect, it } from 'vitest';
import {
  buildContextSnapshot,
  buildRawSegments,
  estimateToolTokens,
  normalizeSegments,
} from '@/lib/context/estimate';

function message(role: 'system' | 'user' | 'assistant' | 'toolResult'): AgentMessage {
  if (role === 'system') return { role, content: '你是助手', timestamp: 1 };
  if (role === 'user') return { role, content: '帮我看一下', timestamp: 2 };
  if (role === 'assistant') {
    return {
      role,
      content: [{ type: 'text', text: '好的，我来读。' }],
      timestamp: 3,
    } as AgentMessage;
  }
  return {
    role,
    toolCallId: 'c1',
    toolName: 'read_page',
    content: [{ type: 'text', text: '页面正文'.repeat(100) }],
    isError: false,
    timestamp: 4,
  } as AgentMessage;
}

describe('上下文估算', () => {
  it('分段覆盖 system/user/assistant/tool', () => {
    const segments = buildRawSegments([
      message('system'),
      message('user'),
      message('assistant'),
      message('toolResult'),
    ]);
    expect(segments.map((segment) => segment.kind).sort()).toEqual(
      ['system', 'user', 'assistant', 'tool'].sort(),
    );
  });

  it('归一后百分比相加为 1', () => {
    const segments = normalizeSegments(
      [
        { kind: 'system', label: 's', tokens: 10, ratio: 0 },
        { kind: 'tool', label: 't', tokens: 30, ratio: 0 },
      ],
      100,
    );
    expect(segments.reduce((sum, segment) => sum + segment.ratio, 0)).toBeCloseTo(1);
  });

  it('快照把 used 和 window 放进同一个比例', () => {
    const snapshot = buildContextSnapshot({
      messages: [message('system'), message('user'), message('toolResult')],
      window: 1_000,
      compactionCount: 0,
    });
    expect(snapshot.used).toBeGreaterThan(0);
    expect(snapshot.ratio).toBeGreaterThan(0);
    expect(snapshot.ratio).toBeLessThanOrEqual(1);
    expect(snapshot.segments.every((segment) => segment.ratio >= 0)).toBe(true);
  });
  it('工具定义单独成段，并且计入总量', () => {
    const messages = [message('system'), message('user'), message('assistant')];
    const tools = estimateToolTokens([
      { name: 'read_page', description: '读取当前页面正文', parameters: { type: 'object' } },
      { name: 'click', description: '点击元素', parameters: { type: 'object' } },
    ]);

    expect(tools.items).toBe(2);
    expect(tools.tokens).toBeGreaterThan(0);

    const withoutTools = buildContextSnapshot({ messages, window: 100_000, compactionCount: 0 });
    const withTools = buildContextSnapshot({
      messages,
      window: 100_000,
      tools,
      compactionCount: 0,
    });

    // 没有真实 usage 时，工具定义是固定成本，必须加进总量，否则水位偏低。
    expect(withTools.used - withoutTools.used).toBe(tools.tokens);
    expect(withTools.segments.some((segment) => segment.kind === 'tools')).toBe(true);

    const toolsSegment = withTools.segments.find((segment) => segment.kind === 'tools');
    expect(toolsSegment?.tokens).toBeGreaterThan(0);
  });

  it('有真实 usage 时不重复累加工具定义', () => {
    const anchored = {
      role: 'assistant',
      content: [{ type: 'text', text: '好了' }],
      usage: { input: 4_000, output: 500, cacheRead: 500, totalTokens: 5_000 },
      timestamp: 3,
    } as unknown as AgentMessage;

    const snapshot = buildContextSnapshot({
      messages: [message('system'), anchored],
      window: 100_000,
      tools: { tokens: 9_000, items: 18 },
      compactionCount: 0,
    });

    // usage 里已经含工具定义，再补一次就会把窗口算爆。
    expect(snapshot.used).toBe(5_000);
    expect(snapshot.source).toBe('actual');
  });
});
