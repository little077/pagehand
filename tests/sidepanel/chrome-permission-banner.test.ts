import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ChromePermissionBanner } from '@/entrypoints/sidepanel/components/ChromePermissionBanner';

describe('浏览器权限授权条', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('写明缺哪一项权限，并给出「允许并继续」', () => {
    const html = renderToStaticMarkup(
      createElement(ChromePermissionBanner, {
        permission: 'bookmarks',
        label: '书签',
        onGranted: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );

    expect(html).toContain('继续需要「书签」权限');
    expect(html).toContain('允许并继续');
    expect(html).toContain('设置 →');
    expect(html).toContain('aria-label="稍后再说"');
  });
});
