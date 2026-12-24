import { normalizeContext } from '@earendil-works/pi-ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toPiModel } from '@/lib/agent/model';
import { streamModel } from '@/lib/agent/model-stream';

const model = toPiModel({
  presetId: 'custom',
  baseUrl: 'https://example.invalid/v1',
  apiKey: 'test',
  modelId: 'fixture',
});

function request(fetch: typeof globalThis.fetch, signal?: AbortSignal) {
  return streamModel(model, normalizeContext({ messages: [] }), { apiKey: 'test', fetch, signal });
}

function answer(interrupted = false) {
  const chunk = {
    choices: [{ index: 0, delta: { content: '回答' }, finish_reason: interrupted ? null : 'stop' }],
  };
  return new Response(
    `data: ${JSON.stringify(chunk)}\n\n${interrupted ? '' : 'data: [DONE]\n\n'}`,
    {
      headers: { 'Content-Type': 'text/event-stream' },
    },
  );
}

function failure(status: number, code = 'failed', headers: Record<string, string> = {}) {
  return Response.json(
    { error: { message: code, code } },
    { status, headers: { 'retry-after-ms': '1', ...headers } },
  );
}

afterEach(() => vi.restoreAllMocks());

describe('主模型请求重试', () => {
  it('把模型上的自定义请求头发往服务端且保留 Authorization', async () => {
    const customModel = toPiModel(
      {
        presetId: 'custom',
        baseUrl: 'https://example.invalid/v1',
        apiKey: 'test-key',
        modelId: 'fixture',
        headers: [
          { name: 'x-opencode-session', value: '{{sessionId}}' },
          { name: 'Authorization', value: 'Bearer wrong' },
        ],
      },
      'conversation-1',
    );
    let sentHeaders = new Headers();
    const result = await streamModel(customModel, normalizeContext({ messages: [] }), {
      apiKey: 'test-key',
      fetch: async (_input, init) => {
        sentHeaders = new Headers(init?.headers);
        return answer();
      },
    }).result();

    expect(result.stopReason, result.errorMessage).toBe('stop');
    expect(sentHeaders.get('x-opencode-session')).toBe('conversation-1');
    expect(sentHeaders.get('authorization')).toBe('Bearer test-key');
  });

  it.each([408, 409, 429, 500, 502, 503, 504])('%i 后只重试失败请求，成功即停', async (status) => {
    const fetch = vi.fn().mockResolvedValueOnce(failure(status)).mockResolvedValueOnce(answer());
    const result = await request(fetch).result();
    expect(result.stopReason, result.errorMessage).toBe('stop');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[1].body).toEqual(fetch.mock.calls[0]?.[1].body);
  });

  it('临时断网和服务不可用后，第三次请求可成功', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(failure(503))
      .mockResolvedValueOnce(answer());
    expect((await request(fetch).result()).stopReason).toBe('stop');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('连续失败时最多发出三次请求，保留最终错误', async () => {
    const fetch = vi.fn(async () => failure(503, 'service_unavailable'));
    const result = await request(fetch).result();
    expect(result.stopReason).toBe('error');
    expect(result.errorMessage).toContain('service_unavailable');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each([
    [400, 'context_length_exceeded'],
    [401, 'invalid_api_key'],
    [403, 'permission_denied'],
    [404, 'model_not_found'],
    [429, 'insufficient_quota'],
    [429, 'insufficient_balance'],
  ] as const)('%i %s 不重试', async (status, code) => {
    const fetch = vi.fn(async () => failure(status, code));
    const result = await request(fetch).result();
    expect(result.stopReason).toBe('error');
    expect(result.errorMessage).toContain(code);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('遵守服务端禁止重试的响应头', async () => {
    const fetch = vi.fn(async () => failure(503, 'busy', { 'x-should-retry': 'false' }));
    expect((await request(fetch).result()).stopReason).toBe('error');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('密钥错误不会因网关建议重试而重复发送', async () => {
    const fetch = vi.fn(async () => failure(401, 'invalid_api_key', { 'x-should-retry': 'true' }));
    expect((await request(fetch).result()).stopReason).toBe('error');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('429 只在 type 标明额度耗尽时也保留错误并停止', async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        { error: { type: 'insufficient_quota', message: '余额不足' } },
        { status: 429 },
      ),
    );
    const result = await request(fetch).result();
    expect(result.errorMessage).toContain('余额不足');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('非 JSON 的 429 仍按临时限流处理', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('busy', { status: 429, headers: { 'retry-after-ms': '1' } }),
      )
      .mockResolvedValueOnce(answer());
    expect((await request(fetch).result()).stopReason).toBe('stop');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('服务端要求等待超过 30 秒时直接报错', async () => {
    const fetch = vi.fn(
      async () => new Response('busy', { status: 429, headers: { 'Retry-After': '31' } }),
    );
    const result = await request(fetch).result();
    expect(result.stopReason).toBe('error');
    expect(result.errorMessage).toContain('31s');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('还在等待响应头时停止，底层请求也会取消', async () => {
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_, init) =>
        new Promise((_, reject) => {
          const signal = init?.signal;
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );
    const pending = request(fetch, controller.signal).result();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    controller.abort();
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect((await pending).stopReason).toBe('aborted');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('收到响应头后停止，正在读取的响应体也会取消', async () => {
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(async (_, init) => {
      const signal = init?.signal;
      const body = new ReadableStream({
        start(stream) {
          signal?.addEventListener('abort', () => stream.error(signal.reason), { once: true });
        },
      });
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    });
    const output = request(fetch, controller.signal);
    for await (const event of output) {
      if (event.type === 'start') {
        controller.abort();
        expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      }
    }
    expect((await output.result()).stopReason).toBe('aborted');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('在退避等待中停止，立即取消且不发起下一次请求', async () => {
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const controller = new AbortController();
    const fetch = vi.fn(async () => failure(429, 'busy', { 'retry-after-ms': '15000' }));
    const pending = request(fetch, controller.signal).result();
    try {
      await vi.waitFor(() => expect(timer).toHaveBeenCalledWith(expect.any(Function), 15_000));
    } finally {
      controller.abort();
    }
    expect((await pending).stopReason).toBe('aborted');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([false, true])('输出开始后不会重放，断流=%s', async (interrupted) => {
    const fetch = vi.fn(async () => answer(interrupted));
    const output = request(fetch);
    const deltas: string[] = [];
    for await (const event of output) {
      if (event.type === 'text_delta') deltas.push(event.delta);
    }
    expect(deltas).toEqual(['回答']);
    expect((await output.result()).stopReason).toBe(interrupted ? 'error' : 'stop');
    expect(fetch).toHaveBeenCalledOnce();
  });
});
