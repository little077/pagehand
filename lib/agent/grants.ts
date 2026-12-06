import { browser } from 'wxt/browser';

export interface GrantKey {
  origin: string;
  toolName: string;
}

export const GRANTS_STORAGE_KEY = 'pagehand.grants.v1';

export function grantKeyOf(key: GrantKey): string {
  return `${key.origin}::${key.toolName}`;
}

export function isGranted(grants: string[], key: GrantKey | null): boolean {
  if (!key) return false;
  return grants.includes(grantKeyOf(key));
}

export function withGrant(grants: string[], key: GrantKey): string[] {
  const next = grantKeyOf(key);
  return grants.includes(next) ? grants : [...grants, next];
}

/** 只有普通网页的 origin 能被授权；chrome:// 之类的地址每次都要问。 */
export function originOfUrl(url: string | null | undefined): string | null {
  if (!url || !/^https?:/i.test(url)) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

let cache: string[] | null = null;

export async function loadGrants(): Promise<string[]> {
  if (cache) return cache;
  const stored = await browser.storage.local.get(GRANTS_STORAGE_KEY);
  const value = stored[GRANTS_STORAGE_KEY];
  cache = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
  return cache;
}

export async function addGrant(key: GrantKey): Promise<string[]> {
  const grants = withGrant(await loadGrants(), key);
  cache = grants;
  await browser.storage.local.set({ [GRANTS_STORAGE_KEY]: grants });
  return grants;
}

export async function removeGrant(key: GrantKey): Promise<string[]> {
  const target = grantKeyOf(key);
  const grants = (await loadGrants()).filter((item) => item !== target);
  cache = grants;
  await browser.storage.local.set({ [GRANTS_STORAGE_KEY]: grants });
  return grants;
}

/** 把 `origin::toolName` 拆回结构，损坏的条目直接跳过。 */
export function parseGrantKeys(grants: string[]): GrantKey[] {
  const parsed: GrantKey[] = [];
  for (const raw of grants) {
    const index = raw.indexOf('::');
    if (index <= 0) continue;
    const origin = raw.slice(0, index);
    const toolName = raw.slice(index + 2);
    if (origin && toolName) parsed.push({ origin, toolName });
  }
  return parsed;
}
