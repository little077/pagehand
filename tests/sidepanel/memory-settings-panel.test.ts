import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MemorySettingsPanel } from '@/entrypoints/sidepanel/components/MemorySettingsPanel';
import type { MemoryView } from '@/lib/ipc/protocol';

const memory = (overrides: Partial<MemoryView> = {}): MemoryView => ({
  id: 'mem-1',
  content: '我只投 Agent 岗',
  kind: 'profile',
  scope: 'global',
  pinned: true,
  enabled: true,
  origin: 'user',
  createdAt: 1,
  updatedAt: Date.now(),
  lastUsedAt: null,
  useCount: 0,
  ...overrides,
});

const baseProps = {
  memories: [],
  loading: false,
  savedTick: 0,
  error: null,
  memoryEnabled: true,
  onToggleMemoryEnabled: () => {},
  logs: [],
  notice: null as string | null,
  organizing: false,
  onOrganize: () => {},
  onRefresh: () => {},
  onSave: () => {},
  onDelete: () => {},
  onToggle: () => {},
  onClear: () => {},
};

describe('记忆设置面板', () => {
  it('空列表说清这是什么，并给出两个下一步', () => {
    const html = renderToStaticMarkup(createElement(MemorySettingsPanel, baseProps));

    expect(html).toContain('记忆');
    expect(html).toContain('还没有记忆');
    expect(html).toContain('记住');
    expect(html).toContain('添加记忆');
    expect(html).toContain('启用跨会话记忆');
  });

  it('列表带内容、类型、范围、来源与可访问的开关和操作', () => {
    const html = renderToStaticMarkup(
      createElement(MemorySettingsPanel, { ...baseProps, memories: [memory()] }),
    );

    expect(html).toContain('我只投 Agent 岗');
    expect(html).toContain('资料');
    expect(html).toContain('所有网站');
    expect(html).toContain('你添加的');
    expect(html).toContain('置顶记忆：我只投 Agent 岗');
    expect(html).toContain('启用记忆：我只投 Agent 岗');
    expect(html).toContain('编辑记忆：我只投 Agent 岗');
    expect(html).toContain('删除记忆：我只投 Agent 岗');
    expect(html).toContain('清除全部记忆');
  });

  it('站点记忆标明只在哪个网站生效，停用的标出来', () => {
    const html = renderToStaticMarkup(
      createElement(MemorySettingsPanel, {
        ...baseProps,
        memories: [
          memory({
            id: 'mem-2',
            content: 'BOSS直聘的薪资只按年包算',
            kind: 'site',
            scope: 'site:zhipin.com',
            origin: 'model',
            enabled: false,
          }),
        ],
      }),
    );

    expect(html).toContain('仅 zhipin.com');
    expect(html).toContain('Agent 写的');
    expect(html).toContain('已停用');
    expect(html).toContain('aria-checked="false"');
  });

  it('总开关关闭时开关为关，并说明不会删除已有记忆', () => {
    const html = renderToStaticMarkup(
      createElement(MemorySettingsPanel, { ...baseProps, memoryEnabled: false }),
    );

    expect(html).toContain('aria-label="启用跨会话记忆"');
    expect(html).toContain('不会被删除');
    expect(html).toContain('aria-checked="false"');
  });

  it('有「立即整理」按钮，并显示整理结果与日志', () => {
    const html = renderToStaticMarkup(
      createElement(MemorySettingsPanel, {
        ...baseProps,
        memories: [memory()],
        notice: '整理完成：合并 1 组 · 停用 1 条',
        logs: [
          {
            id: 'log-1',
            at: Date.now(),
            kind: 'organize',
            summary: '合并 1 组 · 停用 1 条',
            details: ['合并 2 条 → 回答先给结论再展开', '停用：旧口径'],
            counts: { add: 0, update: 0, merge: 1, disable: 1 },
          },
        ],
      }),
    );
    expect(html).toContain('立即整理记忆');
    expect(html).toContain('立即整理');
    expect(html).toContain('整理完成：合并 1 组 · 停用 1 条');
    expect(html).toContain('最近整理记录');
    expect(html).toContain('合并 2 条 → 回答先给结论再展开');
    expect(html).toContain('停用：旧口径');
    expect(html).toContain('整理记忆');
  });

  it('整理中禁用按钮并显示进度文案', () => {
    const html = renderToStaticMarkup(
      createElement(MemorySettingsPanel, { ...baseProps, organizing: true }),
    );
    expect(html).toContain('整理中…');
    expect(html).toContain('disabled');
  });

  it('停用的记忆带上原因，自动改过的记忆标出最近自动来源', () => {
    const html = renderToStaticMarkup(
      createElement(MemorySettingsPanel, {
        ...baseProps,
        memories: [
          memory({
            id: 'mem-3',
            content: '旧口径',
            enabled: false,
            disabledReason: '与时区要求矛盾',
            auto: { kind: 'organize', at: Date.now() },
          }),
        ],
      }),
    );
    expect(html).toContain('已停用：与时区要求矛盾');
    expect(html).toContain('最近自动整理');
  });

  it('加载与错误状态都有文案', () => {
    const loading = renderToStaticMarkup(
      createElement(MemorySettingsPanel, { ...baseProps, loading: true }),
    );
    expect(loading).toContain('正在读取本机记忆');

    const failed = renderToStaticMarkup(
      createElement(MemorySettingsPanel, {
        ...baseProps,
        error: '内容看起来包含密码，不会保存为记忆',
      }),
    );
    expect(failed).toContain('内容看起来包含密码，不会保存为记忆');
  });
});
