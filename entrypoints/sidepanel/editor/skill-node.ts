import { Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { SkillNodeView } from './SkillNodeView';

export const PAGEHAND_SKILL_TYPE = 'skillRef';

export interface SkillRefAttrs {
  name: string;
  title: string;
  /** 引用那一刻的用途说明，只用于悬停提示；技能后来改了描述，旧块仍显示旧文案。 */
  description: string;
}

/**
 * 输入框里被引用的技能：原子节点，不可编辑，只能整块删除。
 * 用户自己打的字和「用了哪条技能」是两类东西，不能混在同一个文本流里。
 */
export const PagehandSkillNode = Node.create({
  name: PAGEHAND_SKILL_TYPE,
  group: 'inline',
  inline: true,
  atom: true,
  draggable: false,
  selectable: true,

  addAttributes() {
    return {
      name: { default: '' },
      title: { default: '' },
      description: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-pagehand-skill]',
        getAttrs: (element) => {
          if (typeof element === 'string') return false;
          const name = element.getAttribute('data-skill-name') ?? '';
          if (!name) return false;
          return {
            name,
            title: element.getAttribute('data-skill-title') || name,
            description: element.getAttribute('data-skill-description') || '',
          } satisfies SkillRefAttrs;
        },
      },
    ];
  },

  renderHTML({ node }) {
    const attrs = node.attrs as SkillRefAttrs;
    return [
      'span',
      {
        'data-pagehand-skill': 'true',
        'data-skill-name': attrs.name,
        'data-skill-title': attrs.title,
        ...(attrs.description ? { 'data-skill-description': attrs.description } : {}),
      },
      `技能：${attrs.title}`,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(SkillNodeView);
  },
});
