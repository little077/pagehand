import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { Model } from '@earendil-works/pi-ai';
import { describe, expect, it } from 'vitest';
import { compact } from '@/lib/context/compactor';
import { contextTokens } from '@/lib/context/estimate';
import { buildPlan } from '@/lib/context/plan';
import { DEFAULT_COMPACTION_POLICY } from '@/lib/context/types';

function user(text: string): AgentMessage {
  return { role: 'user', content: text, timestamp: 1 };
}

function assistant(text: string, toolCallId?: string): AgentMessage {
  return {
    role: 'assistant',
    content: toolCallId
      ? [
          { type: 'text' as const, text },
          { type: 'toolCall' as const, id: toolCallId, name: 'read_page', arguments: {} },
        ]
      : [{ type: 'text' as const, text }],
    timestamp: 2,
  } as AgentMessage;
}

function toolResult(toolCallId: string, text: string): AgentMessage {
  return {
    role: 'toolResult',
    toolCallId,
    toolName: 'read_page',
    content: [{ type: 'text', text }],
    isError: false,
    timestamp: 3,
  } as AgentMessage;
}

/** 把保留区预算压到 1 token，等价于“只保留最后一个块”。 */
const TINY_KEEP = { keepRecentRatio: 0, keepRecentMinTokens: 1, keepRecentMaxTokens: 1 };

describe('压缩器', () => {
  it('没有模型结果时能用规则摘要生成 checkpoint，且不丢用户目标', async () => {
    const big = '评论内容'.repeat(5_000);
    const messages = [
      user('把评论看完，只统计含退款的'),
      assistant(big, 'c1'),
      toolResult('c1', big),
      assistant(big, 'c2'),
      toolResult('c2', big),
      assistant(big, 'c3'),
      toolResult('c3', big),
    ];
    const window = Math.max(1, Math.round(contextTokens(messages) / 0.8));
    const plan = buildPlan({
      messages,
      checkpoints: [],
      window,
      budgetLeft: window,
      policy: {
        ...DEFAULT_COMPACTION_POLICY,
        ...TINY_KEEP,
        minSavingsRatio: 0,
        cooldownMs: 0,
      },
    });
    expect(plan.action.kind).toBe('compact');

    const result = await compact({
      messages,
      plan,
      previous: null,
      model: { id: 'fake' } as Model<'openai-completions'>,
      apiKey: '',
      policy: { ...DEFAULT_COMPACTION_POLICY, ...TINY_KEEP },
      skipLlm: true,
    });
    expect(result.checkpoint.degraded).toBe(true);
    expect(result.checkpoint.coveredTranscriptCount).toBeGreaterThan(0);
    expect(result.checkpoint.workingMemory.goal).toContain('评论');
    expect(result.checkpoint.afterTokens).toBeLessThan(result.checkpoint.beforeTokens);
  });
});
