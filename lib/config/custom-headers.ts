import type { ProviderHeader } from '@/lib/ipc/protocol';

export const SESSION_ID_PLACEHOLDER = '{{sessionId}}';

const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const MANAGED_HEADERS = new Set(['authorization', 'content-type', 'host']);

export function isValidCustomHeaderName(name: string): boolean {
  return HEADER_NAME_PATTERN.test(name);
}

export function isManagedCustomHeaderName(name: string): boolean {
  return MANAGED_HEADERS.has(name.toLowerCase());
}

export function isValidCustomHeaderValue(value: string): boolean {
  return !/[\r\n]/.test(value);
}

function toHeaderList(value: unknown): ProviderHeader[] {
  if (!Array.isArray(value)) return [];
  const result: ProviderHeader[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.name !== 'string' || typeof record.value !== 'string') continue;
    const name = record.name.trim();
    const value = record.value.trim();
    if (!name || !value) continue;
    if (!isValidCustomHeaderName(name) || isManagedCustomHeaderName(name)) continue;
    if (!isValidCustomHeaderValue(value)) continue;
    result.push({ name, value });
  }
  return result;
}

export function normalizeCustomHeaders(value: unknown): ProviderHeader[] | undefined {
  const list = toHeaderList(value);
  return list.length > 0 ? list : undefined;
}

export function resolveCustomHeaders(
  headers: readonly ProviderHeader[] | undefined,
  sessionId?: string,
): Record<string, string> | undefined {
  const effectiveSessionId = sessionId?.trim() || crypto.randomUUID();
  const resolved: Record<string, string> = {};
  for (const header of toHeaderList(headers)) {
    const value = header.value.replaceAll(SESSION_ID_PLACEHOLDER, effectiveSessionId);
    if (value) resolved[header.name] = value;
  }
  return Object.keys(resolved).length > 0 ? resolved : undefined;
}
