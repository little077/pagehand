import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BrowserPermissionsPanel } from '@/entrypoints/sidepanel/components/BrowserPermissionsPanel';

describe('浏览器权限面板', () => {
  const html = renderToStaticMarkup(createElement(BrowserPermissionsPanel));

  it('每个按需权限用一行开关展示，而不是允许/撤销按钮', () => {
    expect(html).toContain('书签');
    expect(html).toContain('浏览记录');
    expect(html).toContain('下载');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-label="允许「书签」权限"');
    expect(html).toContain('aria-checked="false"');
    expect(html).not.toContain('>允许<');
    expect(html).not.toContain('>撤销<');
  });
});
