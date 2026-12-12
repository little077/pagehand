import { describe, expect, it } from 'vitest';
import {
  isSearchEngineId,
  SEARCH_ENGINE_IDS,
  SEARCH_ENGINES,
  searchEngineOrder,
} from '@/lib/search/engines';

describe('搜索引擎适配', () => {
  it('查询词被编码，且结果页落在引擎自己的域名下', () => {
    for (const id of SEARCH_ENGINE_IDS) {
      const engine = SEARCH_ENGINES[id];
      const url = new URL(engine.buildUrl('中文 关键词 & test'));
      expect(
        url.hostname === engine.hostSuffix || url.hostname.endsWith(`.${engine.hostSuffix}`),
      ).toBe(true);
      expect(url.href).toContain(encodeURIComponent('中文 关键词 & test'));
    }
  });

  it('降级顺序里主引擎在第一位，且不重复', () => {
    const order = searchEngineOrder('baidu');
    expect(order.map((engine) => engine.id)).toEqual(['baidu', 'bing']);
    expect(searchEngineOrder('bing').map((engine) => engine.id)).toEqual(['bing', 'baidu']);
  });

  it('只认已实现的引擎 id', () => {
    expect(isSearchEngineId('bing')).toBe(true);
    expect(isSearchEngineId('baidu')).toBe(true);
    expect(isSearchEngineId('google')).toBe(false);
    expect(isSearchEngineId(undefined)).toBe(false);
  });
});
