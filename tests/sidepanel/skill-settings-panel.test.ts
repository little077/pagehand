import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  type SkillDraftInput,
  SkillEditor,
  type SkillForm,
  SkillSettingsPanel,
} from '@/entrypoints/sidepanel/components/SkillSettingsPanel';
import type { SkillView } from '@/lib/ipc/protocol';
import { readSkill, writeSkill } from '@/lib/skills/store';
import { skillTool } from '@/lib/tools/skill';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const skill = (overrides: Partial<SkillView> = {}): SkillView => ({
  name: 'comment-inventory',
  title: '评论盘点',
  description: '统计页面评论总数并抽样，适用于需要滚动加载评论区时。',
  enabled: true,
  origin: 'model',
  updatedAt: Date.now(),
  ...overrides,
});

const baseProps = {
  skills: [],
  loading: false,
  detail: null,
  detailLoading: false,
  savedTick: 0,
  error: null,
  onRefresh: () => {},
  onRead: () => {},
  onSave: () => {},
  onToggle: () => {},
  onDelete: () => {},
};

const form: SkillForm = {
  name: 'comment-inventory',
  title: '评论盘点',
  description: '统计评论总数并抽样。',
  body: '1. inspect 找容器。',
};

describe('技能设置面板', () => {
  it('空列表说清这是什么，并给出两个下一步', () => {
    const html = renderToStaticMarkup(createElement(SkillSettingsPanel, baseProps));

    expect(html).toContain('技能');
    expect(html).toContain('还没有技能');
    expect(html).toContain('把这个流程存成技能');
    expect(html).toContain('新建技能');
    expect(html).toContain('用 / 引用');
  });

  it('列表带名字、用途、来源和可访问的开关与操作', () => {
    const html = renderToStaticMarkup(
      createElement(SkillSettingsPanel, { ...baseProps, skills: [skill()] }),
    );

    expect(html).toContain('评论盘点');
    expect(html).toContain('统计页面评论总数');
    expect(html).toContain('Agent 写的');
    expect(html).toContain('启用技能 评论盘点');
    expect(html).toContain('编辑技能 评论盘点');
    expect(html).toContain('删除技能 评论盘点');
  });

  it('停用的技能标注出来，开关状态为关', () => {
    const html = renderToStaticMarkup(
      createElement(SkillSettingsPanel, { ...baseProps, skills: [skill({ enabled: false })] }),
    );

    expect(html).toContain('已停用');
    expect(html).toContain('aria-checked="false"');
  });

  it('加载与错误状态都有文案', () => {
    const loading = renderToStaticMarkup(
      createElement(SkillSettingsPanel, { ...baseProps, loading: true }),
    );
    expect(loading).toContain('正在读取本机技能');

    const failed = renderToStaticMarkup(
      createElement(SkillSettingsPanel, { ...baseProps, error: '技能名只能用字母数字和连字符' }),
    );
    expect(failed).toContain('技能名只能用字母数字和连字符');
  });
});

describe('技能编辑器', () => {
  it('四个字段都有标签，新建时按钮是「保存技能」', () => {
    const html = renderToStaticMarkup(
      createElement(SkillEditor, {
        form: { ...form, name: '', title: '', description: '', body: '' },
        editing: null,
        error: null,
        onChange: () => {},
        onCancel: () => {},
        onSave: () => {},
      }),
    );

    expect(html).toContain('名字');
    expect(html).toContain('显示名');
    expect(html).toContain('什么时候用');
    expect(html).toContain('正文');
    expect(html).toContain('保存技能');
    // 三个必填字段都空着时保存按钮不可点。
    expect(html).toContain('disabled');
  });

  it('编辑已有技能时名字锁定，按钮是「保存修改」', () => {
    const html = renderToStaticMarkup(
      createElement(SkillEditor, {
        form,
        editing: 'comment-inventory',
        error: null,
        onChange: () => {},
        onCancel: () => {},
        onSave: () => {},
      }),
    );

    expect(html).toContain('保存修改');
    expect(html).toContain('value="comment-inventory"');
    expect(html).toContain('disabled');
  });
});

it('安装岗位采集后能一次读完，并能覆盖已有流程绑定', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const save = vi.fn<(input: SkillDraftInput) => void>();
  const props = { ...baseProps, onSave: save };
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

  try {
    await act(() => root.render(createElement(SkillSettingsPanel, { ...props, loading: true })));
    expect(button('安装内置技能模板 招聘岗位采集')?.disabled).toBe(true);
    await act(() => root.render(createElement(SkillSettingsPanel, props)));
    act(() => button('安装内置技能模板 招聘岗位采集')?.click());
    expect(save).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ name: 'job-collect', flow: '' }),
    );
    expect(container.textContent).not.toContain('求职投递');
    expect(container.textContent).not.toContain('抖音 Codex 评论回复');
    const draft = save.mock.calls[0]?.[0];
    expect(draft?.name).toBe('job-collect');
    if (!draft) throw new Error('未收到模板安装请求');
    expect(draft.overwrite).toBeUndefined();
    await writeSkill({ ...draft, origin: 'user', session: '' });
    const saved = await readSkill(draft.name);
    expect(saved?.flow).toBeUndefined();
    const result = await skillTool.execute(
      'read-collect',
      { action: 'read', name: draft.name },
      undefined,
    );
    expect(result.details.hasMore).toBe(false);
    expect(result.content[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining(draft.body),
    });

    // 同名自定义技能原来可能绑定了流程，明确覆盖模板才解除，普通编辑不改变绑定。
    if (!saved) throw new Error('技能写入后未找到');
    await writeSkill({ ...saved, flow: 'delivery' });
    await act(() =>
      root.render(
        createElement(SkillSettingsPanel, {
          ...props,
          skills: [{ ...saved, flow: 'delivery' }],
        }),
      ),
    );
    act(() => button('覆盖更新内置技能模板 招聘岗位采集')?.click());
    const update = save.mock.calls[1]?.[0];
    expect(update?.overwrite).toBe(true);
    await writeSkill({ ...saved, ...update });
    expect((await readSkill(draft.name))?.flow).toBeUndefined();
  } finally {
    act(() => root.unmount());
  }
});
