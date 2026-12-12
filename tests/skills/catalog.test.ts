import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildSystemPrompt, SYSTEM_PROMPT } from '@/lib/agent/prompt';
import { estimateTextTokens } from '@/lib/context/tokens';
import {
  currentSkillSection,
  ensureSkillCatalog,
  invalidateSkillCatalog,
  MAX_INDEX_SKILLS,
  MAX_INDEX_TOKENS,
  renderSkillSection,
  resetSkillCatalog,
  skillCatalogStale,
} from '@/lib/skills/catalog';
import { writeSkill } from '@/lib/skills/store';
import type { SkillMeta } from '@/lib/skills/types';

function meta(name: string, overrides: Partial<SkillMeta> = {}): SkillMeta {
  return {
    name,
    title: `${name} 标题`,
    description: `${name} 的用途说明，适用于同类任务。`,
    origin: 'model',
    session: 's',
    enabled: true,
    updatedAt: 1,
    path: `skills/${name}/SKILL.md`,
    ...overrides,
  };
}

function indexLines(section: string): string[] {
  return section.split('\n').filter((line) => line.startsWith('- '));
}

describe('技能索引', () => {
  beforeEach(() => resetSkillCatalog());

  it('没有技能时不产生任何索引段', () => {
    expect(renderSkillSection([])).toBe('');
    expect(renderSkillSection([meta('a', { enabled: false })])).toBe('');
  });

  it('只列启用的技能，按更新时间倒序', () => {
    const section = renderSkillSection([
      meta('older', { updatedAt: 1, enabled: false }),
      meta('first', { updatedAt: 10 }),
      meta('second', { updatedAt: 20 }),
    ]);

    const lines = indexLines(section);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('second');
    expect(lines[1]).toContain('first');
    expect(section).toContain('<skills>');
    expect(section).toContain('</skills>');
  });

  it('超过 30 条时截断，并说明还有多少个没列出', () => {
    const skills = Array.from({ length: MAX_INDEX_SKILLS + 1 }, (_, index) =>
      meta(`skill-${index}`, { updatedAt: index }),
    );

    const section = renderSkillSection(skills);
    expect(indexLines(section)).toHaveLength(MAX_INDEX_SKILLS);
    expect(section).toContain('另有 1 个技能未列出');
  });

  it('总 token 超预算时按更新时间丢弃，仍不超过上限', () => {
    const skills = Array.from({ length: MAX_INDEX_SKILLS }, (_, index) =>
      meta(`skill-with-long-description-${index}`, {
        description: '描'.repeat(80),
        updatedAt: index,
      }),
    );

    const section = renderSkillSection(skills);
    expect(estimateTextTokens(section)).toBeLessThanOrEqual(MAX_INDEX_TOKENS);
    expect(indexLines(section).length).toBeLessThan(MAX_INDEX_SKILLS);
    expect(section).toContain('未列出');
  });

  it('写入后索引变脏，重新加载能带上新技能', async () => {
    expect(await ensureSkillCatalog()).toBe('');
    expect(skillCatalogStale()).toBe(false);

    await writeSkill({
      name: 'catalog-live',
      title: '目录测试',
      description: '验证新技能会进入索引。',
      body: '1. 读页面。',
      origin: 'model',
      session: 's',
    });
    invalidateSkillCatalog();
    expect(skillCatalogStale()).toBe(true);

    const section = await ensureSkillCatalog();
    expect(section).toContain('catalog-live');
    expect(currentSkillSection()).toBe(section);
    expect(skillCatalogStale()).toBe(false);
  });

  it('没有技能时系统提示逐字不变，有技能时追加在末尾', () => {
    expect(buildSystemPrompt('')).toBe(SYSTEM_PROMPT);

    const withSkills = buildSystemPrompt('<skills>\n- 示例\n</skills>');
    expect(withSkills.startsWith(SYSTEM_PROMPT)).toBe(true);
    expect(withSkills.endsWith('<skills>\n- 示例\n</skills>')).toBe(true);
  });
});
