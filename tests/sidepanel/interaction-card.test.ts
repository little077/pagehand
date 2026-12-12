import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InteractionCard } from '@/entrypoints/sidepanel/components/InteractionCard';
import type { InteractionItem } from '@/lib/ipc/protocol';

function item(questions: InteractionItem['questions']): InteractionItem {
  return {
    kind: 'interaction',
    id: 'interaction-1',
    toolCallId: 'call-1',
    mode: 'ask',
    title: '想确认一下',
    questions,
    status: 'pending',
    startedAt: 0,
  };
}

function render(questions: InteractionItem['questions']) {
  return renderToStaticMarkup(createElement(InteractionCard, { item: item(questions), onRespond }));
}

function onRespond() {}

const twoOptions = [{ id: 'q1', question: '要什么？', options: [{ label: 'A' }, { label: 'B' }] }];

describe('提问卡片的初始状态', () => {
  it('不预选任何选项', () => {
    const html = render(twoOptions);
    expect(html).toContain('aria-selected="false"');
    expect(html).not.toContain('aria-selected="true"');
    expect(html).not.toContain('"bg-surface-soft"');
  });

  it('提示先选一项，而不是暗示按 Enter 就提交', () => {
    const html = render(twoOptions);
    expect(html).toContain('↑↓ 选一项，或直接输入');
    expect(html).not.toContain('Enter 提交');
  });

  it('没有选项时只提示写完按 Enter', () => {
    expect(render([{ id: 'q1', question: '还有什么要补充？' }])).toContain('写完按 Enter');
  });
});
