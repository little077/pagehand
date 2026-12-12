import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { describe, expect, it } from 'vitest';
import { buildContextSnapshot, buildRawSegments, normalizeSegments } from '@/lib/context/estimate';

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
});
