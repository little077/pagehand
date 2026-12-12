import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { describe, expect, it } from 'vitest';
import type { ContextBlock, WorkingMemory } from '@/lib/context/types';
import {
  deterministicWorkingMemory,
  mergeWorkingMemory,
  parseWorkingMemory,
  renderWorkingMemory,
} from '@/lib/context/working-memory';

const valid = {
  version: 1,
  goal: '把评论看完',
  constraints: ['只统计含退款的评论'],
  page: { url: 'https://example.com/video', title: '测试视频' },
  facts: [
    { text: '共 120 条', evidence: 'b1' },
    { text: '幻觉事实', evidence: 'b9' },
  ],
  completed: [{ action: 'read_page', result: '读到 20 条', verified: false }],
  pending: ['继续滚动'],
  errors: [{ what: '选择器过宽', avoid: '加父级限定' }],
  sideEffects: [{ action: 'interact', target: '评论图标', verified: false }],
  nextStep: '滚到底再统计',
  doNotRepeat: ['read_page 第 1 页'],
  openQuestions: [],
  episode: '先读了评论。',
  refs: ['artifact://s/read_page/abc'],
};

function block(role: ContextBlock['role'], messages: AgentMessage[]): ContextBlock {
  return {
    id: 'b1',
    role,
    start: 0,
    end: messages.length,
    messages,
    tokens: 100,
  };
}

describe('WorkingMemory', () => {
  it('丢弃没有 evidence 或 evidence 不存在的 fact', () => {
    const memory = parseWorkingMemory(JSON.stringify(valid), new Set(['b1']));
    expect(memory.facts).toHaveLength(1);
    expect(memory.facts[0]?.text).toBe('共 120 条');
    expect(memory.page?.url).toBe('https://example.com/video');
  });

  it('渲染成可读的交接单', () => {
    const memory = parseWorkingMemory(JSON.stringify(valid), new Set(['b1']));
    const text = renderWorkingMemory(memory);
    expect(text).toContain('目标：把评论看完');
    expect(text).toContain('下一步：滚到底再统计');
    expect(text).toContain('artifact://s/read_page/abc');
  });

  it('合并时去重且限制条数', () => {
    const one: WorkingMemory = {
      ...parseWorkingMemory(JSON.stringify(valid), new Set(['b1'])),
      facts: [{ text: 'a', evidence: 'b1' }],
    };
    const two: WorkingMemory = { ...one, facts: [{ text: 'a', evidence: 'b1' }] };
    const merged = mergeWorkingMemory(one, two);
    expect(merged.facts).toHaveLength(1);
  });

  it('规则摘要只把 interact/tab 当副作用', () => {
    const read = block('tool', [
      {
        role: 'toolResult',
        toolCallId: 'c1',
        toolName: 'read_page',
        content: [{ type: 'text', text: '正文' }],
        isError: false,
        timestamp: 1,
      } as AgentMessage,
    ]);
    const click = block('tool', [
      {
        role: 'toolResult',
        toolCallId: 'c2',
        toolName: 'interact',
        content: [{ type: 'text', text: '已点击' }],
        isError: false,
        timestamp: 2,
      } as AgentMessage,
    ]);
    const memory = deterministicWorkingMemory({ blocks: [read, click] });
    expect(memory.sideEffects).toHaveLength(1);
    expect(memory.sideEffects[0]?.action).toBe('interact');
  });
});
