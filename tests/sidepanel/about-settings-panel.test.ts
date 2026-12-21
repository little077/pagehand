import { existsSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Dialog } from '@/components/ui/dialog';
import {
  ABOUT_LINKS,
  AboutSettingsPanel,
  WECHAT_QR_SRC,
} from '@/entrypoints/sidepanel/components/AboutSettingsPanel';

describe('关于面板', () => {
  const html = renderToStaticMarkup(createElement(AboutSettingsPanel, { version: '0.1.1' }));

  it('展示许可协议与商业授权说明，不再出现 MIT', () => {
    expect(html).toContain('AGPL-3.0-only');
    expect(html).toContain('闭源或商业使用需联系作者授权');
    expect(html).not.toContain('MIT');
    expect(html).toContain('0.1.1');
  });

  it('一行放齐个人站点、GitHub、许可、反馈，不重复出现', () => {
    expect(ABOUT_LINKS.site).toBe('https://zixi-jushi-g5moyonk8f1.qoder.zone/');
    expect(ABOUT_LINKS.repo).toBe('https://github.com/little077/pagehand');
    expect(ABOUT_LINKS.issues).toBe('https://github.com/little077/pagehand/issues');
    expect(ABOUT_LINKS.license).toBe('https://github.com/little077/pagehand/blob/main/LICENSE');
    expect(html).toContain(ABOUT_LINKS.site);
    expect(html).toContain(ABOUT_LINKS.repo);
    expect(html).toContain(ABOUT_LINKS.issues);
    expect(html).toContain(ABOUT_LINKS.license);
    expect(html).toContain('个人站点');
    expect(html).toContain('问题反馈');
    expect(html).not.toContain('项目与反馈');
    expect(html).not.toContain('版本信息');
    // 个人站点只出现一次，GitHub 只作为顶部链接出现一次
    expect(html.split(ABOUT_LINKS.site).length - 1).toBe(1);
    expect(html.split(`href="${ABOUT_LINKS.repo}"`).length - 1).toBe(1);
  });

  it('关注作者：哔哩哔哩、微信公众号二维码、邮箱', () => {
    expect(ABOUT_LINKS.bilibili).toBe('https://space.bilibili.com/191826288');
    expect(ABOUT_LINKS.email).toBe('1837687575@qq.com');
    expect(html).toContain(ABOUT_LINKS.bilibili);
    expect(html).toContain('aria-label="复制邮箱：1837687575@qq.com"');
    expect(html).not.toContain('mailto:');
    expect(html).toContain('自习居士又来啦');
    expect(html).toContain('关注作者');
    expect(html).toContain('微信公众号');
    expect(html).toContain('扫码关注');
    expect(html).toContain('aria-label="微信公众号：点击查看二维码"');
    expect(html).not.toContain('role="dialog"');
    expect(WECHAT_QR_SRC).toBe('/wechat-official-qr.jpg');
    expect(existsSync('public/wechat-official-qr.jpg')).toBe(true);

    const dialog = renderToStaticMarkup(
      createElement(
        Dialog,
        { open: true, title: '微信公众号', onClose: () => {} },
        createElement('img', { src: WECHAT_QR_SRC, alt: 'Pagehand 微信公众号二维码' }),
      ),
    );
    expect(dialog).toContain('role="dialog"');
    expect(dialog).toContain('aria-modal="true"');
    expect(dialog).toContain('微信公众号');
    expect(dialog).toContain(WECHAT_QR_SRC);
    expect(dialog).toContain('关闭');
  });

  it('外链带安全属性，点击走 tabs.create 而不是 window 的 open', () => {
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer noopener"');
    const helper = readFileSync('entrypoints/sidepanel/lib/open-external.ts', 'utf-8');
    expect(helper).toContain('browser.tabs.create');
    expect(helper).not.toContain('window.open');
    const component = readFileSync(
      'entrypoints/sidepanel/components/AboutSettingsPanel.tsx',
      'utf-8',
    );
    expect(component).not.toContain('window.open');
    // 点邮箱复制到剪贴板，并用现有 Toast 提示结果
    expect(component).toContain('copyToClipboard');
    expect(component).toContain("t('aboutEmailCopied'");
  });
});
