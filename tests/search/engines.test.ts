import { describe, expect, it } from 'vitest';
import {
  BUILTIN_ENGINE_IDS,
  BUILTIN_ENGINES,
  buildCustomEngine,
  isBuiltinEngineId,
  resolveEngines,
  resolveTemplateUrl,
  searchEngineOrder,
  templateHasPlaceholder,
} from '@/lib/search/engines';

describe('内置搜索引擎适配', () => {
  it('查询词被编码，且结果页落在引擎自己的域名下', () => {
    for (const id of BUILTIN_ENGINE_IDS) {
      const engine = BUILTIN_ENGINES[id];
      const url = new URL(engine.buildUrl('中文 关键词 & test'));
      expect(
        url.hostname === engine.hostSuffix || url.hostname.endsWith(`.${engine.hostSuffix}`),
      ).toBe(true);
      expect(url.href).toContain(encodeURIComponent('中文 关键词 & test'));
    }
  });

  it('内置引擎都要求停在引擎域名，且不是自定义', () => {
    for (const id of BUILTIN_ENGINE_IDS) {
      expect(BUILTIN_ENGINES[id].verifyHost).toBe(true);
      expect(BUILTIN_ENGINES[id].custom).toBe(false);
    }
  });

  it('降级顺序里主引擎在第一位，且不包含自定义引擎', () => {
    const engines = resolveEngines([]);
    const order = searchEngineOrder('baidu', engines);
    expect(order.map((engine) => engine.id)).toEqual(['baidu', 'bing', 'google', 'ddg']);
    expect(searchEngineOrder('google', engines).map((engine) => engine.id)[0]).toBe('google');
  });

  it('只认已实现的内置引擎 id', () => {
    expect(isBuiltinEngineId('bing')).toBe(true);
    expect(isBuiltinEngineId('ddg')).toBe(true);
    expect(isBuiltinEngineId('sogou')).toBe(false);
    expect(isBuiltinEngineId(undefined)).toBe(false);
  });
});

describe('自定义引擎', () => {
  const config = {
    id: 'custom-1',
    name: '站内文档',
    urlTemplate: 'https://docs.example.com/search?q={query}&lang=zh',
  };

  it('占位符被替换为编码后的查询词', () => {
    const url = resolveTemplateUrl(config.urlTemplate, 'a b&c');
    expect(url).toBe('https://docs.example.com/search?q=a%20b%26c&lang=zh');
  });

  it('多种占位符写法都认', () => {
    expect(templateHasPlaceholder('https://x.com/s?q=%s')).toBe(true);
    expect(templateHasPlaceholder('https://x.com/s?q={searchTerms}')).toBe(true);
    expect(templateHasPlaceholder('https://x.com/s?q={search_term}')).toBe(true);
    expect(templateHasPlaceholder('https://x.com/s?q={q}')).toBe(true);
    expect(templateHasPlaceholder('https://x.com/s?q=').valueOf()).toBe(false);
  });

  it('无占位符时退化为追加 q 参数', () => {
    expect(resolveTemplateUrl('https://x.com/search', 'k')).toBe('https://x.com/search?q=k');
  });

  it('从配置构造出的引擎走通用抽取、关闭宿主校验、标记为自定义', () => {
    const engine = buildCustomEngine(config);
    expect(engine).not.toBeNull();
    expect(engine?.custom).toBe(true);
    expect(engine?.verifyHost).toBe(false);
    expect(engine?.hostSuffix).toBe('docs.example.com');
    expect(engine?.buildUrl('hi')).toContain('q=hi');
  });

  it('非法地址（非 http/https 或解析失败）被拒绝', () => {
    expect(
      buildCustomEngine({ id: 'x', name: 'x', urlTemplate: 'javascript:alert(1)' }),
    ).toBeNull();
    expect(buildCustomEngine({ id: 'y', name: 'y', urlTemplate: 'not a url' })).toBeNull();
  });

  it('自定义 id 与内置冲突时不覆盖内置引擎', () => {
    const engines = resolveEngines([
      { id: 'bing', name: '假的', urlTemplate: 'https://evil.com/?q={query}' },
    ]);
    const bing = engines.find((engine) => engine.id === 'bing');
    expect(bing?.custom).toBe(false);
    expect(engines.filter((engine) => engine.custom)).toHaveLength(0);
  });
});
