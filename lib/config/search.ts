/**
 * 联网搜索的本机设置：默认用哪个引擎、搜完是否关掉后台标签页、以及用户自己添加的引擎。
 *
 * engine 是某个引擎 id（内置或自定义）。自定义引擎只存名称与结果页地址模板，
 * 不存密钥；地址非法的条目在归一化时直接丢弃，保证运行时拿到的集合都是可解析的。
 */

import { browser } from 'wxt/browser';
import { BUILTIN_ENGINE_IDS } from '@/lib/search/engines';
import type { CustomSearchEngineConfig, SearchEngineId } from '@/lib/search/types';

/** 自定义引擎数量上限：再多用户也选不过来，且逐个降级重试会拖慢一轮搜索。 */
export const MAX_CUSTOM_ENGINES = 10;

export interface SearchSettings {
  engine: SearchEngineId;
  /** true 表示每次搜索完成后关闭后台标签页（现开现关）；false 时保留最多 3 个搜索标签页复用，支持并行搜一批查询。 */
  closeTab: boolean;
  customEngines: CustomSearchEngineConfig[];
}

export const SEARCH_SETTINGS_STORAGE_KEY = 'pagehand.search.v1';

export const DEFAULT_SEARCH_SETTINGS: SearchSettings = {
  engine: 'bing',
  closeTab: false,
  customEngines: [],
};

/** 结果页地址是否可作为自定义引擎：必须是 http(s) 且能被 URL 解析。 */
export function isValidUrlTemplate(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 生成自定义引擎 id；与内置 id 不会冲突（前缀 custom-）。 */
export function createCustomEngineId(): SearchEngineId {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `custom-${rand}`;
}

function normalizeCustomEngines(value: unknown): CustomSearchEngineConfig[] {
  if (!Array.isArray(value)) return [];
  const out: CustomSearchEngineConfig[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id : '';
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const urlTemplate = typeof record.urlTemplate === 'string' ? record.urlTemplate.trim() : '';
    if (!id || seen.has(id) || !isValidUrlTemplate(urlTemplate)) continue;
    if (BUILTIN_ENGINE_IDS.includes(id as (typeof BUILTIN_ENGINE_IDS)[number])) continue;
    seen.add(id);
    out.push({ id, name, urlTemplate });
    if (out.length >= MAX_CUSTOM_ENGINES) break;
  }
  return out;
}

export function normalizeSearchSettings(value: unknown): SearchSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SEARCH_SETTINGS };
  const record = value as Record<string, unknown>;
  const customEngines = normalizeCustomEngines(record.customEngines);
  const knownIds = new Set<string>([
    ...BUILTIN_ENGINE_IDS,
    ...customEngines.map((engine) => engine.id),
  ]);
  const engine =
    typeof record.engine === 'string' && knownIds.has(record.engine)
      ? record.engine
      : DEFAULT_SEARCH_SETTINGS.engine;
  return {
    engine,
    closeTab: record.closeTab === true,
    customEngines,
  };
}

export async function loadSearchSettings(): Promise<SearchSettings> {
  const stored = await browser.storage.local.get(SEARCH_SETTINGS_STORAGE_KEY);
  return normalizeSearchSettings(stored[SEARCH_SETTINGS_STORAGE_KEY]);
}

export async function saveSearchSettings(settings: SearchSettings): Promise<SearchSettings> {
  const normalized = normalizeSearchSettings(settings);
  await browser.storage.local.set({ [SEARCH_SETTINGS_STORAGE_KEY]: normalized });
  return normalized;
}
