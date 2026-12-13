import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessageActions } from '@/entrypoints/sidepanel/components/MessageActions';

function render(align?: 'start' | 'end', onFork?: () => void) {
  return renderToStaticMarkup(
    createElement(MessageActions, {
      getPlainText: () => '渲染后的正文',
      markdown: '# 标题\n\n正文',
      align,
      onFork,
    }),
  );
}

describe('消息复制按钮', () => {
  it('同时提供纯文本和 Markdown 两个入口', () => {
    const html = render();
    expect(html).toContain('aria-label="复制文字"');
    expect(html).toContain('aria-label="复制 Markdown"');
  });

  it('hover 提示写清两种复制的差别', () => {
    const html = render();
    expect(html).toContain('复制成可直接粘贴的纯文本');
    expect(html).toContain('保留标题、代码块和链接写法');
  });

  it('默认收起，只在悬停或聚焦时出现', () => {
    const html = render();
    expect(html).toContain('opacity-0');
    expect(html).toContain('group-hover/msg:opacity-100');
    expect(html).toContain('focus-within:opacity-100');
  });

  it('跟随消息方向：回答靠左、用户消息靠右', () => {
    expect(render('start')).toContain('justify-start');
    expect(render('end')).toContain('justify-end');
  });

  it('靠左时提示框改成左对齐，避免往左溢出', () => {
    expect(render('start')).toContain('left-[-4px]');
    expect(render('end')).toContain('right-[-4px]');
  });
});

describe('分叉入口', () => {
  it('不传回调时不出现，普通复制条不受影响', () => {
    const html = render();
    expect(html).not.toContain('aria-label="在此分叉"');
    expect(html).not.toContain('GitFork');
  });

  it('传了回调才出现，并说明分叉会带走什么', () => {
    const html = render('start', () => {});
    expect(html).toContain('aria-label="在此分叉"');
    expect(html).toContain('复制到这条回答为止');
  });
});
