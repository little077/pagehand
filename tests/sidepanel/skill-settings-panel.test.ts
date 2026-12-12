import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  SkillEditor,
  type SkillForm,
  SkillSettingsPanel,
} from '@/entrypoints/sidepanel/components/SkillSettingsPanel';
import type { SkillView } from '@/lib/ipc/protocol';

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
