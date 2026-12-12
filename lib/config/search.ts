/**
 * 联网搜索的本机设置：用哪个引擎、搜完是否关掉后台标签页。
 *
 * 只有这两个项，不再扩展「引擎列表 / 排序 / 自定义脚本」——每多一项就要多一组失败组合，
 * 而用户真正关心的只是「中文准不准」和「别在我标签栏里堆东西」。
 */

import { browser } from 'wxt/browser';
import { isSearchEngineId } from '@/lib/search/engines';
import type { SearchEngineId } from '@/lib/search/types';

export interface SearchSettings {
  engine: SearchEngineId;
  /** true 表示每次搜索完成后关闭后台标签页；关闭后下次搜索会重新开。 */
  closeTab: boolean;
}

export const SEARCH_SETTINGS_STORAGE_KEY = 'pagehand.search.v1';

export const DEFAULT_SEARCH_SETTINGS: SearchSettings = { engine: 'bing', closeTab: false };

export function normalizeSearchSettings(value: unknown): SearchSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SEARCH_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    engine: isSearchEngineId(record.engine) ? record.engine : DEFAULT_SEARCH_SETTINGS.engine,
    closeTab: record.closeTab === true,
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
