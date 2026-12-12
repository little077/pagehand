import { describe, expect, it } from 'vitest';
import {
  createCustomEngineId,
  DEFAULT_SEARCH_SETTINGS,
  isValidUrlTemplate,
  normalizeSearchSettings,
} from '@/lib/config/search';

describe('搜索设置归一化', () => {
  it('缺失或损坏时回落默认值', () => {
    expect(normalizeSearchSettings(undefined)).toEqual(DEFAULT_SEARCH_SETTINGS);
    expect(normalizeSearchSettings('bing')).toEqual(DEFAULT_SEARCH_SETTINGS);
    expect(normalizeSearchSettings({ engine: 'sogou', closeTab: 'yes' })).toEqual(
      DEFAULT_SEARCH_SETTINGS,
    );
  });

  it('内置引擎 id 会被保留，closeTab 必须是 true 才算开启', () => {
    expect(normalizeSearchSettings({ engine: 'baidu', closeTab: true })).toEqual({
      engine: 'baidu',
      closeTab: true,
      customEngines: [],
    });
    expect(normalizeSearchSettings({ engine: 'google', closeTab: 1 }).engine).toBe('google');
    expect(normalizeSearchSettings({ engine: 'baidu', closeTab: 1 }).closeTab).toBe(false);
  });
});

describe('自定义引擎持久化', () => {
  const good = { id: 'custom-a', name: '站内文档', urlTemplate: 'https://x.com/s?q={query}' };

  it('保留合法条目，丢弃地址非法或缺 id 的条目', () => {
    const result = normalizeSearchSettings({
      engine: 'custom-a',
      closeTab: false,
      customEngines: [
        good,
        { id: 'bad-url', name: '坏', urlTemplate: 'javascript:alert(1)' },
        { name: '无 id', urlTemplate: 'https://ok.com/?q={query}' },
      ],
    });
    expect(result.customEngines.map((engine) => engine.id)).toEqual(['custom-a']);
  });

  it('默认引擎指向已不存在的自定义 id 时回落内置', () => {
    const result = normalizeSearchSettings({
      engine: 'custom-missing',
      closeTab: false,
      customEngines: [good],
    });
    expect(result.engine).toBe('bing');
  });

  it('默认引擎指向存活的自定义 id 时保留', () => {
    const result = normalizeSearchSettings({
      engine: 'custom-a',
      closeTab: false,
      customEngines: [good],
    });
    expect(result.engine).toBe('custom-a');
  });

  it('自定义 id 与内置冲突时整条丢弃，避免覆盖精调抽取', () => {
    const result = normalizeSearchSettings({
      engine: 'bing',
      customEngines: [{ id: 'bing', name: '假 Bing', urlTemplate: 'https://evil.com/?q={query}' }],
    });
    expect(result.customEngines).toHaveLength(0);
  });

  it('id 生成带 custom- 前缀且不与内置冲突', () => {
    expect(createCustomEngineId().startsWith('custom-')).toBe(true);
  });

  it('地址校验只认 http(s) 完整链接', () => {
    expect(isValidUrlTemplate('https://x.com/s?q={query}')).toBe(true);
    expect(isValidUrlTemplate('http://x.com/s')).toBe(true);
    expect(isValidUrlTemplate('x.com/s')).toBe(false);
    expect(isValidUrlTemplate('')).toBe(false);
  });
});
