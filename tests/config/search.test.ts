import { describe, expect, it } from 'vitest';
import { DEFAULT_SEARCH_SETTINGS, normalizeSearchSettings } from '@/lib/config/search';

describe('搜索设置归一化', () => {
  it('缺失或损坏时回落默认值', () => {
    expect(normalizeSearchSettings(undefined)).toEqual(DEFAULT_SEARCH_SETTINGS);
    expect(normalizeSearchSettings('bing')).toEqual(DEFAULT_SEARCH_SETTINGS);
    expect(normalizeSearchSettings({ engine: 'google', closeTab: 'yes' })).toEqual(
      DEFAULT_SEARCH_SETTINGS,
    );
  });

  it('只接受已实现的引擎，且 closeTab 必须是 true 才算开启', () => {
    expect(normalizeSearchSettings({ engine: 'baidu', closeTab: true })).toEqual({
      engine: 'baidu',
      closeTab: true,
    });
    expect(normalizeSearchSettings({ engine: 'baidu', closeTab: 1 }).closeTab).toBe(false);
  });
});
