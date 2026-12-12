import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';
import { collectSkillRefs } from '@/entrypoints/sidepanel/components/Composer';
import {
  PAGEHAND_SKILL_TYPE,
  PagehandSkillNode,
  type SkillRefAttrs,
} from '@/entrypoints/sidepanel/editor/skill-node';

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function makeEditor(): Editor {
  editor = new Editor({
    extensions: [StarterKit, PagehandSkillNode],
    content: '',
  });
  return editor;
}

/** 和 Composer 发送时一致：技能块不产生文本，单独进 skills。 */
function composerText(instance: Editor): string {
  return instance
    .getText({
      blockSeparator: '\n',
      textSerializers: {
        hardBreak: () => '\n',
        [PAGEHAND_SKILL_TYPE]: () => '',
      },
    })
    .trim();
}

function insertSkill(instance: Editor, attrs: SkillRefAttrs) {
  instance.commands.insertContent({ type: PAGEHAND_SKILL_TYPE, attrs });
}

const jobCollect: SkillRefAttrs = {
  name: 'job-collect',
  title: '岗位采集',
  description: '在招聘列表页逐条采集岗位信息。',
};

describe('技能引用块', () => {
  it('是原子节点，只能整块删除，不能编辑里面的字', () => {
    const instance = makeEditor();
    insertSkill(instance, jobCollect);

    const node = instance.state.doc.firstChild?.firstChild;

    expect(node?.type.name).toBe(PAGEHAND_SKILL_TYPE);
    expect(node?.isAtom).toBe(true);
    expect(node?.isLeaf).toBe(true);
    // 描述随块存一份快照，供悬停提示用。
    expect(node?.attrs.description).toBe('在招聘列表页逐条采集岗位信息。');
  });

  it('技能块不进 text，由 skills 字段单独承载', () => {
    const instance = makeEditor();
    insertSkill(instance, jobCollect);

    expect(composerText(instance)).toBe('');
    expect(collectSkillRefs(instance.state.doc)).toEqual([
      {
        name: 'job-collect',
        title: '岗位采集',
        description: '在招聘列表页逐条采集岗位信息。',
      },
    ]);
  });

  it('用户自己打的字保留，技能引用不混进正文', () => {
    const instance = makeEditor();
    insertSkill(instance, jobCollect);
    instance.commands.insertContent('杭州，采 20 条');

    expect(composerText(instance)).toBe('杭州，采 20 条');
  });

  it('同名技能只收一次，避免重复挂两遍', () => {
    const instance = makeEditor();
    insertSkill(instance, jobCollect);
    insertSkill(instance, jobCollect);

    expect(collectSkillRefs(instance.state.doc)).toHaveLength(1);
  });

  it('删掉块后没有任何技能引用', () => {
    const instance = makeEditor();
    insertSkill(instance, jobCollect);
    instance.commands.clearContent();

    expect(collectSkillRefs(instance.state.doc)).toEqual([]);
    expect(composerText(instance)).toBe('');
  });
});
