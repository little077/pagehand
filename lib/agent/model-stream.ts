import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';

const streams = openAICompletionsApi();

// 部分兼容接口也用 429 表示余额或套餐耗尽。只识别明确的错误码，避免误拦临时限流。
const QUOTA_ERRORS = new Set([
  'insufficient_quota',
  'insufficient_balance',
  'billing_hard_limit_reached',
  '1308', // 智谱套餐用量已达上限，与 pi-ai 的额度错误分类一致。
]);

async function shouldStopRetrying(response: Response): Promise<boolean> {
  if (response.status !== 429) {
    return (
      [400, 401, 403, 404].includes(response.status) &&
      response.headers.get('x-should-retry') === 'true'
    );
  }
  // 非 JSON 的限流响应继续交给 pi-ai 按状态码处理，原始响应留给 SDK 报错。
  const body = await response
    .clone()
    .json()
    .catch(() => null);
  const error = body?.error ?? body;
  return QUOTA_ERRORS.has(String(error?.code)) || QUOTA_ERRORS.has(error?.type);
}

// 只重试取得响应流之前的 HTTP 请求。流已开始、工具已执行时不能重放整轮。
export const streamModel: typeof streams.streamSimple = (model, context, options) =>
  streams.streamSimple(model, context, {
    ...options,
    maxRetries: 2,
    maxRetryDelayMs: 30_000,
    fetch: async (input, init) => {
      const response = await (options?.fetch ?? fetch)(input, init);
      if (response.ok || !(await shouldStopRetrying(response))) return response;
      // pi-ai 的请求重试器尊重 x-should-retry。只改本地响应，不向服务端发送这个头。
      const headers = new Headers(response.headers);
      headers.set('x-should-retry', 'false');
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    },
  });
