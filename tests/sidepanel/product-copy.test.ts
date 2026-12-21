import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Header } from '@/entrypoints/sidepanel/components/Header';
import { Home } from '@/entrypoints/sidepanel/components/Home';

describe('产品能力文案', () => {
  it('首页保留高风险动作边界，不再铺能力长说明', () => {
    const html = renderToStaticMarkup(
      createElement(Home, {
        configured: true,
        onPick: () => {},
        onOpenSettings: () => {},
      }),
    );

    expect(html).toContain('普通读取和页面操作免确认；高风险动作会先确认');
    expect(html).not.toContain('读这一页，或者直接让它动手');
    expect(html).not.toContain('也能代你点击、填写和跨标签页对比内容');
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
        onOpenFiles: () => {},
        onOpenSettings: () => {},
      }),
    );

    expect(html).toContain('已连接');
    expect(html).not.toContain('只读模式');
    expect(html).not.toContain('运行记录');

    const debugHtml = renderToStaticMarkup(
      createElement(Header, {
        connection: 'ready',
        hasThread: false,
        showTrace: true,
        onNewThread: () => {},
        onOpenTrace: () => {},
        onOpenSessions: () => {},
        onOpenFiles: () => {},
        onOpenSettings: () => {},
      }),
    );
    expect(debugHtml).toContain('运行记录');
  });
});
