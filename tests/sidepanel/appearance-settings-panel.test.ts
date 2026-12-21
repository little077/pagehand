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

  it('展示主题、字体、对话字号、预览与恢复默认', () => {
    expect(html).toContain('跟随系统');
    expect(html).toContain('浅色');
    expect(html).toContain('深色');
    expect(html).toContain('默认');
    expect(html).toContain('衬线');
    expect(html).toContain('等宽');
    expect(html).toContain('对话字号');
    expect(html).toContain('100%');
    expect(html).toContain('ph-chat-bubble');
    expect(html).toContain('ph-markdown');
    expect(html).toContain('恢复默认外观');
  });

  it('不支持读取本机字体时默认隐藏「自定义」；已是自定义时仍如实显示', () => {
    expect(html).not.toContain('>自定义</span>');
    const customHtml = renderToStaticMarkup(
      createElement(AppearanceSettingsPanel, {
        settings: { ...DEFAULT_UI_SETTINGS, fontPreset: 'custom', customFontName: 'KaiTi' },
        onChange: noop,
      }),
    );
    expect(customHtml).toContain('>自定义</span>');
    expect(customHtml).toContain('不支持读取本机字体');
  });
});
