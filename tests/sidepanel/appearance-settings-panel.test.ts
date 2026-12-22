import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppearanceSettingsPanel } from '@/entrypoints/sidepanel/components/AppearanceSettingsPanel';
import { DEFAULT_UI_SETTINGS } from '@/lib/config/ui-settings';

const noop = () => {};

describe('外观面板', () => {
  const html = renderToStaticMarkup(
    createElement(AppearanceSettingsPanel, { settings: DEFAULT_UI_SETTINGS, onChange: noop }),
  );

  it('按行展示主题、语言、字体、对话字号、预览与恢复默认', () => {
    expect(html).toContain('主题');
    expect(html).toContain('界面语言');
    expect(html).toContain('界面字体');
    expect(html).toContain('对话字号');
    expect(html).toContain('100%');
    expect(html).toContain('ph-chat-bubble');
    expect(html).toContain('ph-markdown');
    expect(html).toContain('恢复默认外观');
  });

  it('本机字体不可用时只给内置字体，自定义字体入口不出现', () => {
    expect(html).toContain('不支持读取本机字体');
    expect(html).not.toContain('选择本机字体');
    expect(html).not.toContain('KaiTi');
  });

  it('本机字体可用且选中自定义字体时，展示当前字体与选择入口', () => {
    const host = window as { queryLocalFonts?: () => Promise<never[]> };
    const original = host.queryLocalFonts;
    host.queryLocalFonts = () => Promise.resolve([]);
    try {
      const customHtml = renderToStaticMarkup(
        createElement(AppearanceSettingsPanel, {
          settings: { ...DEFAULT_UI_SETTINGS, fontPreset: 'custom', customFontName: 'KaiTi' },
          onChange: noop,
        }),
      );
      expect(customHtml).toContain('KaiTi');
      expect(customHtml).not.toContain('不支持读取本机字体');
    } finally {
      if (original === undefined) delete host.queryLocalFonts;
      else host.queryLocalFonts = original;
    }
  });
});
