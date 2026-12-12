import { describe, expect, it } from 'vitest';
import {
  contextWindowFor,
  FALLBACK_CONTEXT_WINDOW,
  FALLBACK_MAX_OUTPUT,
  maxOutputFor,
  resolveContextWindow,
  resolveMaxOutputTokens,
} from '@/lib/config/model-capabilities';

describe('模型上下文能力表', () => {
  it('按模型名前缀返回保守窗口', () => {
    expect(contextWindowFor('deepseek-v4-flash')).toBe(1_000_000);
    expect(contextWindowFor('deepseek-flash')).toBe(1_000_000);
    expect(contextWindowFor('deepseek-v4-pro')).toBe(1_000_000);
    expect(contextWindowFor('deepseek-chat')).toBe(64_000);
    expect(contextWindowFor('claude-sonnet-4')).toBe(200_000);
    expect(contextWindowFor('gpt-4.1-mini')).toBe(1_000_000);
    expect(contextWindowFor('gpt-4o')).toBe(128_000);
    expect(contextWindowFor('gemini-2.5-pro')).toBe(1_000_000);
    expect(contextWindowFor('qwen-long')).toBe(1_000_000);
    expect(contextWindowFor('qwen-max')).toBe(128_000);
  });

  it('V4 优先于老款 deepseek，不会被 64K 规则抢走', () => {
    expect(contextWindowFor('deepseek-v4-flash')).not.toBe(64_000);
    expect(contextWindowFor('deepseek-v4-flash')).toBe(1_000_000);
    expect(contextWindowFor('deepseek-reasoner')).toBe(64_000);
  });

  it('更具体的前缀优先，gpt-4.1 不会被 gpt-4 抢走', () => {
    expect(contextWindowFor('gpt-4.1')).toBe(1_000_000);
    expect(contextWindowFor('gpt-4-turbo')).toBe(128_000);
  });

  it('未知模型和空模型名回落 128k', () => {
    expect(contextWindowFor('some-custom-model')).toBe(FALLBACK_CONTEXT_WINDOW);
    expect(contextWindowFor('')).toBe(FALLBACK_CONTEXT_WINDOW);
    expect(contextWindowFor('   ')).toBe(FALLBACK_CONTEXT_WINDOW);
  });

  it('大小写不敏感', () => {
    expect(contextWindowFor('DeepSeek-Chat')).toBe(64_000);
    expect(contextWindowFor('CLAUDE-3')).toBe(200_000);
  });
});

describe('用户覆盖', () => {
  it('合法覆盖优先于能力表', () => {
    expect(resolveContextWindow({ modelId: 'deepseek-chat', override: 32_000 })).toBe(32_000);
  });

  it('非法覆盖回落到能力表，而不是放行', () => {
    expect(resolveContextWindow({ modelId: 'deepseek-chat', override: 1_000 })).toBe(64_000);
    expect(resolveContextWindow({ modelId: 'deepseek-chat', override: 5_000_000 })).toBe(64_000);
    expect(resolveContextWindow({ modelId: 'deepseek-chat', override: '32000' })).toBe(64_000);
    expect(resolveContextWindow({ modelId: 'deepseek-chat', override: Number.NaN })).toBe(64_000);
  });

  it('覆盖值取整', () => {
    expect(resolveContextWindow({ modelId: 'unknown', override: 32_000.6 })).toBe(32_001);
  });
});

describe('模型单次输出上限', () => {
  it('按模型名前缀给保守的输出上限', () => {
    expect(maxOutputFor('deepseek-flash')).toBe(384_000);
    expect(maxOutputFor('deepseek-v4-pro')).toBe(384_000);
    expect(maxOutputFor('deepseek-chat')).toBe(65_536);
    expect(maxOutputFor('claude-sonnet-4')).toBe(64_000);
    expect(maxOutputFor('gpt-4.1-mini')).toBe(32_768);
    expect(maxOutputFor('gemini-2.5-pro')).toBe(32_768);
    expect(maxOutputFor('glm-5')).toBe(16_384);
    expect(maxOutputFor('kimi-k2.5')).toBe(98_304);
  });

  it('V4 一代不会被老款 deepseek 的规则抢走', () => {
    expect(maxOutputFor('deepseek-v4-flash')).toBe(384_000);
    expect(maxOutputFor('deepseek-reasoner')).toBe(65_536);
  });

  it('思考型模型的额度要明显大于一次工具调用，否则回答会说到一半断掉', () => {
    // 回归用例：曾经所有模型共用 8,192，deepseek-flash 的思考阶段把它吃光后只剩半句正文。
    expect(maxOutputFor('deepseek-flash')).toBeGreaterThan(8_192);
  });

  it('老款 gpt-4 族不低于现状，也不越到端点上限之外', () => {
    expect(maxOutputFor('gpt-4o')).toBe(8_192);
    expect(maxOutputFor('gpt-4-turbo')).toBe(8_192);
  });

  it('未知模型回落保守值', () => {
    expect(maxOutputFor('some-custom-model')).toBe(FALLBACK_MAX_OUTPUT);
    expect(maxOutputFor('')).toBe(FALLBACK_MAX_OUTPUT);
  });

  it('合法覆盖优先于能力表', () => {
    expect(resolveMaxOutputTokens({ modelId: 'deepseek-flash', override: 16_000 })).toBe(16_000);
  });

  it('非法覆盖回落能力表，不因为填错就放行超界请求', () => {
    expect(resolveMaxOutputTokens({ modelId: 'deepseek-chat', override: 512 })).toBe(65_536);
    expect(resolveMaxOutputTokens({ modelId: 'deepseek-chat', override: 9_000_000 })).toBe(65_536);
    expect(resolveMaxOutputTokens({ modelId: 'deepseek-chat', override: '32000' })).toBe(65_536);
    expect(resolveMaxOutputTokens({ modelId: 'deepseek-chat', override: Number.NaN })).toBe(65_536);
  });
});
