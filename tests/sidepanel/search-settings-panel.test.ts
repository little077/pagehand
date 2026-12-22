import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SearchSettingsPanel } from '@/entrypoints/sidepanel/components/SearchSettingsPanel';
import { DEFAULT_SEARCH_SETTINGS } from '@/lib/config/search';

const noop = () => {};

describe('联网搜索设置面板', () => {
  it('默认只显示两行设置，不展开自定义引擎表单', () => {
    const html = renderToStaticMarkup(
      createElement(SearchSettingsPanel, { settings: DEFAULT_SEARCH_SETTINGS, onUpdate: noop }),
    );

    expect(html).toContain('默认搜索引擎');
    expect(html).toContain('搜索后关闭标签页');
    expect(html).not.toContain('结果页地址，含 {query}');
    expect(html).not.toContain('添加引擎');
  });

  it('选中自定义引擎后展示地址模板和删除入口', () => {
    const settings = {
      ...DEFAULT_SEARCH_SETTINGS,
      engine: 'custom-1',
      customEngines: [
        {
          id: 'custom-1',
          name: '站内文档',
          urlTemplate: 'https://example.com/search?q={query}',
        },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(SearchSettingsPanel, { settings, onUpdate: noop }),
    );

    expect(html).toContain('https://example.com/search?q={query}');
    expect(html).toContain('aria-label="删除 站内文档"');
  });
});
