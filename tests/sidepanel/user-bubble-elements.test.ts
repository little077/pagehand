import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessageList } from '@/entrypoints/sidepanel/components/MessageList';
import type { ChatItem } from '@/lib/ipc/protocol';

function render(items: ChatItem[]): string {
  return renderToStaticMarkup(
    createElement(MessageList, {
      items,
      busy: false,
      contentRef: createRef<HTMLDivElement>(),
    }),
  );
}

describe('用户气泡里的选中元素', () => {
  it('渲染成 chip，悬停提示给出选择器和页面地址', () => {
    const html = render([
      {
        kind: 'user',
        id: 'u-1',
        text: '看看这个卡片',
        elements: [
          {
            id: 'el-1',
            selector: '#feed > article:nth-of-type(2)',
            tag: 'article',
            label: '周末徒步路线',
            pageUrl: 'https://example.com/feed',
            pickedAt: 1,
          },
        ],
      },
    ]);

    expect(html).toContain('周末徒步路线');
    expect(html).toContain('title="#feed &gt; article:nth-of-type(2) · https://example.com/feed"');
    expect(html).toContain('看看这个卡片');
  });

  it('只有元素、没有文字的消息也能渲染，不显示空气泡', () => {
    const html = render([
      {
        kind: 'user',
        id: 'u-2',
        text: '',
        elements: [
          {
            id: 'el-2',
            selector: '.price',
            tag: 'span',
            label: '价格 ¥199',
            pickedAt: 1,
          },
        ],
      },
    ]);

    expect(html).toContain('价格 ¥199');
    expect(html).not.toContain('bg-bubble');
  });
});
