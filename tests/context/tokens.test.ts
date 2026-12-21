import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { describe, expect, it } from 'vitest';
import {
  estimateContextTokens,
  estimateTextTokens,
  estimateTokens,
  isWideCodePoint,
} from '@/lib/context/tokens';

function user(text: string): AgentMessage {
  return { role: 'user', content: text, timestamp: 1 };
}

describe('token 估算', () => {
  it('中文、假名、全角标点按一字一 token', () => {
    expect(estimateTextTokens('中文')).toBe(2);
    expect(estimateTextTokens('ひらがな')).toBe(4);
    expect(estimateTextTokens('，。！')).toBe(3);
  });

  it('英文按四字符一 token', () => {
    expect(estimateTextTokens('hello world!')).toBe(3);
    expect(estimateTextTokens('abcdefgh')).toBe(2);
  });

  it('星光平面字符只算一个 token', () => {
    expect(isWideCodePoint(0x1f44d)).toBe(true);
    expect(estimateTextTokens('👍')).toBe(1);
  });

  it('中英文混排分别计价', () => {
    // 2 个汉字 + 3 个窄字符（向上取整成 1）
    expect(estimateTextTokens('你好abc')).toBe(3);
  });

  it('空文本与非法输入都是 0', () => {
    expect(estimateTextTokens('')).toBe(0);
    expect(estimateTextTokens(null)).toBe(0);
    expect(estimateTextTokens(undefined)).toBe(0);
  });

  it('同字数的中文估得比英文多', () => {
    const chinese = estimateTextTokens('中'.repeat(400));
    const english = estimateTextTokens('a'.repeat(400));
    expect(chinese).toBe(400);
    expect(english).toBe(100);
    expect(chinese).toBeGreaterThan(english);
  });
});

describe('上下文总量估算', () => {
  it('压缩后新回复用量为零，不从保留区找压缩前的旧用量', () => {
    const messages = [
      {
        role: 'assistant',
        content: [{ type: 'text', text: '已读' }],
        usage: { totalTokens: 50_000 },
        timestamp: 1,
      },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '新回答' }],
        usage: { totalTokens: 0 },
        timestamp: 3,
      },
    ] as AgentMessage[];
    expect(estimateContextTokens(messages, 2)).toEqual({
      tokens: estimateTokens(messages),
      usageTokens: 0,
    });
  });

  it('没有 usage 时逐条累加，并标记为纯估算', () => {
    const messages = [user('帮我看一下这个页面')];
    const estimate = estimateContextTokens(messages);
    expect(estimate.usageTokens).toBe(0);
    expect(estimate.tokens).toBe(estimateTokens(messages));
    expect(estimate.tokens).toBeGreaterThan(0);
  });

  it('有 usage 时以它为锚点，只补锚点之后的新消息', () => {
    const anchor = {
      role: 'assistant',
      content: [{ type: 'text', text: '读完了' }],
      usage: { totalTokens: 50_000 },
      timestamp: 2,
    } as AgentMessage;
    const tail: AgentMessage = {
      role: 'toolResult',
      toolCallId: 'c1',
      toolName: 'read_page',
      content: [{ type: 'text', text: '正文'.repeat(1_000) }],
      isError: false,
      timestamp: 3,
    } as AgentMessage;
    const estimate = estimateContextTokens([user('读一下'), anchor, tail]);
    expect(estimate.usageTokens).toBe(50_000);
    expect(estimate.tokens).toBeGreaterThan(50_000);
    expect(estimate.tokens).toBeLessThan(50_000 + estimateTokens([tail]) + 1);
  });
});
