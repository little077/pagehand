import { describe, expect, it } from 'vitest';
import { filterSkills, type SkillOption } from '@/entrypoints/sidepanel/components/Composer';

const skill = (name: string, title: string, enabled = true): SkillOption => ({
  name,
  title,
  description: '',
  enabled,
});

const skills = [
  skill('comment-inventory', '评论盘点'),
  skill('job-collect', '岗位采集'),
  skill('price-watch', '价格监控'),
  skill('old-one', '旧技能', false),
];

describe('斜杠技能过滤', () => {
  it('空关键词给出全部，但启用的排在前面', () => {
    const result = filterSkills(skills, '');

    expect(result).toHaveLength(4);
    expect(result.at(-1)?.name).toBe('old-one');
    expect(result.at(-1)?.enabled).toBe(false);
  });

  it('按名字或显示名匹配，大小写不敏感', () => {
    expect(filterSkills(skills, 'COMMENT').map((item) => item.name)).toEqual(['comment-inventory']);
    expect(filterSkills(skills, '岗位').map((item) => item.name)).toEqual(['job-collect']);
  });

  it('没有匹配时返回空数组，不抛错', () => {
    expect(filterSkills(skills, 'nope')).toEqual([]);
  });

  it('最多给 6 条，避免浮层盖住输入框', () => {
    const many = Array.from({ length: 10 }, (_, index) => skill(`s-${index}`, `技能${index}`));

    expect(filterSkills(many, '')).toHaveLength(6);
  });
});
