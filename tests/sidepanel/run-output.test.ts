import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageList } from '@/entrypoints/sidepanel/components/MessageList';
import { emptyWorkingMemory } from '@/lib/context/working-memory';
import type { ChatItem, RunProgress } from '@/lib/ipc/protocol';
import { assistant, tool, user } from './runs/fixtures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const container = document.createElement('div');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function render(
  items: ChatItem[],
  busy = true,
  props: { progress?: RunProgress | null; contextRatio?: number | null } = {},
) {
  act(() =>
    root.render(
      createElement(MessageList, {
        items: [...items],
        busy,
        contentRef: { current: null },
        ...props,
      }),
    ),
  );
}

describe('聊天正文、工具组和进度', () => {
  it('模型宣称完成时，显示独立核对的数量差异和未核验动作', () => {
    render(
      [
        {
          kind: 'user',
          id: 'u',
          text: '保存前 3 条',
          run: {
            reason: 'completed',
            calls: 2,
            tokens: 0,
            cacheRead: 0,
            elapsedMs: 2,
            outcome: { openTasks: 1, unverifiedActions: 1, csv: { expected: 3, rows: 2 } },
          },
        },
        assistant('已完成'),
      ],
      false,
    );
    expect(container.textContent).toContain('去重后有 2 行，预期 3 行');
    expect(container.textContent).toContain('清单还有 1 项未完成');
    expect(container.textContent).toContain('1 次页面操作缺少自动验证');
  });
  it('正文从流式到工具开始不换节点，连续工具独立折叠，详情编号跨组递增', () => {
    const plan = assistant('我先检查招聘条件。', 'streaming');
    const items = [user('查岗位'), plan];
    render(items);
    const first = container.querySelector('.ph-markdown');
    expect(first?.textContent).toContain('检查招聘条件');
    items[1] = assistant('我先检查招聘条件。', 'done', plan.id);
    items.push(tool(), assistant(''), tool('read_page', 'running'));
    render(items);
    expect(container.querySelector('.ph-markdown')).toBe(first);
    expect(container.querySelectorAll('[aria-controls^="run-body-"]')).toHaveLength(1);
    items[4] = tool('read_page');
    items.push(assistant('开始整理名单。'), tool('collect'), assistant('结果已保存。'));
    render(items, false);
    const ordered = Array.from(
      container.querySelectorAll('.ph-markdown, [aria-controls^="run-body-"]'),
    );
    expect(
      ordered.map((el) => (el.classList.contains('ph-markdown') ? el.textContent : '工具')),
    ).toEqual(['我先检查招聘条件。', '工具', '开始整理名单。', '工具', '结果已保存。']);
    const groups = container.querySelectorAll<HTMLButtonElement>('[aria-controls^="run-body-"]');
    act(() => groups[1]?.click());
    expect(groups[0]?.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[aria-label^="第 3 步详情"]')).not.toBeNull();
    expect(container.querySelectorAll('.ph-markdown')).toHaveLength(3);
  });

  it('没有正文的公开摘要也可单独展开，纯文本不出现工具壳', () => {
    render([user('你好'), assistant('明白')], false);
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('[aria-controls^="run-body-"]')).toBeNull();
    render([
      user('试试'),
      {
        kind: 'assistant',
        id: 'a',
        status: 'done',
        text: '',
        reasoningSummary: '需要核对两条记录。',
      },
      tool(),
    ]);
    const summary = container.querySelector('details');
    expect(summary?.open).toBe(false);
    expect(summary?.textContent).toContain('需要核对两条记录。');
    expect(container.querySelector('.ph-markdown')).toBeNull();
  });

  it('首字之前停止或超时，继续对话后仍能看到前一轮的结束原因', () => {
    const usage = { calls: 1, tokens: 0, cacheRead: 0, elapsedMs: 2000 };
    render(
      [
        { kind: 'user', id: 'timeout', text: '任务一', run: { ...usage, reason: 'llm_timeout' } },
        assistant(''),
        { kind: 'user', id: 'stop', text: '任务二', run: { ...usage, reason: 'aborted' } },
      ],
      false,
    );
    expect(container.textContent).toContain('模型响应超时，已停止等待');
    expect(container.textContent).toContain('本轮已停止');
    expect(container.querySelector('[aria-controls^="run-body-"]')).toBeNull();
  });

  it('遇到压缩分隔线继续编号，整轮只展示一次总耗时', () => {
    render(
      [
        {
          kind: 'user',
          id: 'u',
          text: '查列表',
          run: { reason: 'completed', calls: 3, tokens: 0, cacheRead: 0, elapsedMs: 32000 },
        },
        tool(),
        {
          kind: 'context_divider',
          id: 'd',
          checkpointId: 'c',
          coveredItemCount: 2,
          beforeTokens: 300,
          afterTokens: 150,
          summary: emptyWorkingMemory(),
          status: 'done',
          createdAt: 1_500,
        },
        tool('read_page'),
        assistant('完成'),
      ],
      false,
    );
    expect(container.textContent).toMatch(
      /第 1 步.*以上内容已压缩.*第 2 步.*完成.*已执行 2 个工具/,
    );
    expect(container.textContent?.match(/32 秒/g)).toHaveLength(1);
  });

  it('运行中的工具组显示进度条，工具结束后进度条消失、显示已执行，正文接在下方', () => {
    const u = user('查一下');
    const base = Date.now();
    const progress: RunProgress = {
      userId: u.id,
      startedAt: base,
      pausedMs: 0,
      pausedAt: null,
      activity: '正在检查页面元素',
      steps: 1,
      failed: 0,
      calls: 2,
      tokens: 1200,
      limit: 150,
    };
    const items: ChatItem[] = [u, tool('inspect', 'running', { startedAt: base })];
    render(items, true, { progress, contextRatio: 0.42 });
    const bar = container.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-label')).toBe('本轮上下文占用');
    expect(bar?.getAttribute('aria-valuenow')).toBe('42');
    expect(container.textContent).toContain('第 1 步 · 正在检查页面元素');
    expect(container.textContent).toContain('请求 2/150');
    expect(container.textContent).toContain('窗口 42%');
    expect(container.textContent).not.toContain('已完成');

    items[1] = tool('inspect', 'ok', { startedAt: base });
    items.push(assistant('好了', 'streaming'));
    render(items, true, { progress, contextRatio: 0.42 });
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(container.textContent).toContain('第 1 步 · 已执行');
    expect(container.querySelector('.ph-markdown')?.textContent).toContain('好了');
    const text = container.textContent ?? '';
    expect(text.indexOf('第 1 步 · 已执行')).toBeLessThan(text.indexOf('好了'));
  });

  it('等待模型输出时显示思考中，不显示进度条', () => {
    render([user('查一下')], true);
    expect(container.textContent).toContain('思考中…');
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('运行中按秒刷新耗时，工具结束后释放计时器', () => {
    vi.useFakeTimers();
    const u = user('查一下');
    const base = Date.now();
    const progress: RunProgress = {
      userId: u.id,
      startedAt: base,
      pausedMs: 0,
      pausedAt: null,
      activity: '正在检查页面元素',
      steps: 1,
      failed: 0,
      calls: 1,
      tokens: 0,
      limit: null,
    };
    const items: ChatItem[] = [u, tool('inspect', 'running', { startedAt: base })];
    render(items, true, { progress, contextRatio: 0.3 });
    act(() => vi.advanceTimersByTime(3_000));
    expect(container.textContent).toContain('3 秒');
    expect(container.textContent).toContain('窗口 30%');
    items[1] = tool('inspect', 'ok', { startedAt: base });
    items.push(assistant('好了', 'done'));
    render(items, false, { progress, contextRatio: 0.3 });
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
