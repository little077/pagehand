import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Home } from '@/entrypoints/sidepanel/components/Home';

const html = renderToStaticMarkup(
  createElement(Home, { configured: true, onPick: () => {}, onOpenSettings: () => {} }),
);

describe('首页场景卡', () => {
  it('四张卡都渲染出来', () => {
    for (const title of ['投简历之前', '买车前', '周末去哪', '办事指南']) {
      expect(html).toContain(title);
    }
  });

  it('副标题是使用场景，不再是页面动作', () => {
    expect(html).toContain('这岗位到底要什么');
    expect(html).toContain('真实车主在骂什么');
    expect(html).toContain('只留值得去的');
    expect(html).toContain('少跑一趟');
  });
});
