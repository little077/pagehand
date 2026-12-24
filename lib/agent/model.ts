import type { Model } from '@earendil-works/pi-ai';
import { resolveCustomHeaders } from '@/lib/config/custom-headers';
import { resolveContextWindow, resolveMaxOutputTokens } from '@/lib/config/model-capabilities';
import type { ProviderConfig } from '@/lib/ipc/protocol';

export function toPiModel(config: ProviderConfig, sessionId?: string): Model<'openai-completions'> {
  const input: ('text' | 'image')[] = config.supportsImages ? ['text', 'image'] : ['text'];
  const headers = resolveCustomHeaders(config.headers, sessionId);
  return {
    id: config.modelId,
    name: config.modelId,
    api: 'openai-completions',
    provider: config.presetId === 'custom' ? 'pagehand-custom' : config.presetId,
    baseUrl: config.baseUrl,
    ...(headers ? { headers } : {}),
    input,
    reasoning: false,
    contextWindow: resolveContextWindow({
      modelId: config.modelId,
      override: config.contextWindow,
    }),
    maxTokens: resolveMaxOutputTokens({
      modelId: config.modelId,
      override: config.maxOutputTokens,
    }),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}
