import { describe, expect, it } from 'vitest';
import { fetchOpenAIModels, parseOpenAIModelIds } from '@/lib/config/models';

describe('parseOpenAIModelIds', () => {
  it('reads the OpenAI data[].id shape', () => {
    expect(
      parseOpenAIModelIds({
        object: 'list',
        data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }],
      }),
    ).toEqual(['deepseek-chat', 'deepseek-reasoner']);
  });

  it('accepts a bare array of ids or objects', () => {
    expect(parseOpenAIModelIds(['glm-4.6', { id: 'glm-4.5' }])).toEqual(['glm-4.6', 'glm-4.5']);
  });

  it('trims, drops blanks and deduplicates', () => {
    expect(
      parseOpenAIModelIds({
        data: [{ id: ' qwen3-max ' }, { id: 'qwen3-max' }, { id: '' }, { name: 'x' }, null],
      }),
    ).toEqual(['qwen3-max']);
  });

  it('returns an empty list for unknown payloads', () => {
    expect(parseOpenAIModelIds({ error: 'nope' })).toEqual([]);
    expect(parseOpenAIModelIds(null)).toEqual([]);
  });

  it('获取模型列表时附加自定义请求头且保留 Authorization', async () => {
    let sent = new Headers();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input, init) => {
      sent = new Headers(init?.headers);
      return Response.json({ data: [{ id: 'm1' }] });
    }) as typeof fetch;
    try {
      expect(
        await fetchOpenAIModels('https://example.com/v1/', 'sk-key', {
          'x-session': 'conv-1',
        }),
      ).toEqual(['m1']);
      expect(sent.get('x-session')).toBe('conv-1');
      expect(sent.get('authorization')).toBe('Bearer sk-key');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
