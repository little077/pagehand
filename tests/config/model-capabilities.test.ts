import { describe, expect, it } from 'vitest';
import {
  contextWindowFor,
  FALLBACK_CONTEXT_WINDOW,
  resolveContextWindow,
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
