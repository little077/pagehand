import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Header } from '@/entrypoints/sidepanel/components/Header';
import { Home } from '@/entrypoints/sidepanel/components/Home';

describe('产品能力文案', () => {
  it('首页说明会代操作，但保留高风险动作边界', () => {
    const html = renderToStaticMarkup(
      createElement(Home, {
        configured: true,
        onPick: () => {},
        onOpenSettings: () => {},
      }),
    );

    expect(html).toContain('也能代你点击、填写和跨标签页对比内容');
    expect(html).toContain('发送、付款、删除、提交表单等高风险动作会先确认');
    expect(html).toContain('普通读取和页面操作免确认；高风险动作会先确认');
    expect(html).not.toContain('第一版只有读取能力');
    expect(html).not.toContain('它不会点击、填写或提交');
  });

  it('连接状态不再标成只读模式', () => {
    const html = renderToStaticMarkup(
      createElement(Header, {
        connection: 'ready',
        hasThread: false,
        onNewThread: () => {},
        onOpenTrace: () => {},
        onOpenSessions: () => {},
        onOpenSettings: () => {},
      }),
    );

    expect(html).toContain('已连接');
    expect(html).not.toContain('只读模式');
  });
});
