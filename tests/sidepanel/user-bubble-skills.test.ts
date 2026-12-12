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

const userItem: ChatItem = {
  kind: 'user',
  id: 'u-1',
  text: '杭州，采 20 条',
  skills: [
    {
      name: 'job-collect',
      title: '岗位采集',
      description: '在招聘列表页逐条采集岗位信息。',
    },
  ],
};

describe('用户气泡里的技能引用', () => {
  it('技能渲染成块，不把「使用技能」句子摊在正文里', () => {
    const html = render([userItem]);

    expect(html).toContain('岗位采集');
    expect(html).toContain('杭州，采 20 条');
    expect(html).not.toContain('使用技能「');
  });

  it('悬停提示用插入时的描述快照', () => {
    const html = render([userItem]);

    expect(html).toContain('title="在招聘列表页逐条采集岗位信息。"');
  });

  it('只有技能、没有文字的消息也能渲染，不显示空气泡', () => {
    const html = render([{ ...userItem, text: '' }]);

    expect(html).toContain('岗位采集');
    expect(html).not.toContain('bg-bubble');
  });

  it('没有技能引用的旧消息保持原样', () => {
    const html = render([{ kind: 'user', id: 'u-2', text: '只写了任务' }]);

    expect(html).toContain('只写了任务');
    expect(html).not.toContain('ph-composer-skill');
  });
});
