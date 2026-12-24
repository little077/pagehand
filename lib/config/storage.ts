import { browser } from 'wxt/browser';
import { normalizeCustomHeaders } from '@/lib/config/custom-headers';
import { normalizeContextWindow, normalizeMaxOutputTokens } from '@/lib/config/model-capabilities';
import type { ProviderConfig } from '@/lib/ipc/protocol';

export const CONFIG_STORAGE_KEY = 'pagehand.provider.v1';

function isProviderConfig(value: unknown): value is ProviderConfig {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.presetId === 'string' &&
    typeof record.baseUrl === 'string' &&
    typeof record.modelId === 'string' &&
    typeof record.apiKey === 'string' &&
    (record.supportsImages === undefined || typeof record.supportsImages === 'boolean') &&
    (record.contextWindow === undefined || typeof record.contextWindow === 'number') &&
    (record.maxOutputTokens === undefined || typeof record.maxOutputTokens === 'number')
  );
}

export async function loadConfig(): Promise<ProviderConfig | null> {
  const stored = await browser.storage.local.get(CONFIG_STORAGE_KEY);
  const value = stored[CONFIG_STORAGE_KEY];
  if (!isProviderConfig(value)) return null;
  const headers = normalizeCustomHeaders(value.headers);
  const normalized = { ...value };
  if (headers) normalized.headers = headers;
  else delete normalized.headers;
  return normalized;
}

export async function saveConfig(config: ProviderConfig): Promise<ProviderConfig> {
  const contextWindow = normalizeContextWindow(config.contextWindow);
  const maxOutputTokens = normalizeMaxOutputTokens(config.maxOutputTokens);
  const headers = normalizeCustomHeaders(config.headers);
  const normalized: ProviderConfig = {
    presetId: config.presetId,
    baseUrl: config.baseUrl.trim().replace(/\/+$/, ''),
    modelId: config.modelId.trim(),
    apiKey: config.apiKey.trim(),
    supportsImages: config.supportsImages === true,
    ...(headers ? { headers } : {}),
    ...(contextWindow !== null ? { contextWindow } : {}),
    ...(maxOutputTokens !== null ? { maxOutputTokens } : {}),
  };
  await browser.storage.local.set({ [CONFIG_STORAGE_KEY]: normalized });
  return normalized;
}

export function maskApiKey(apiKey: string): string {
  if (apiKey.length <= 8) return '••••••••';
  return `${apiKey.slice(0, 4)}••••${apiKey.slice(-4)}`;
}
