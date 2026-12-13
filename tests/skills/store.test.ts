import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  listSkills,
  onSkillLibraryChanged,
  readSkill,
  removeSkill,
  setSkillEnabled,
  skillPath,
  skillsRevision,
  writeSkill,
} from '@/lib/skills/store';
import { SKILL_BODY_MAX_CHARS, SkillError } from '@/lib/skills/types';
import { LIBRARY_SCOPE } from '@/lib/vfs/paths';
import { listAllFiles, putTextFile } from '@/lib/vfs/store';

function draft(name: string, overrides: Partial<Parameters<typeof writeSkill>[0]> = {}) {
  return {
    name,
    title: `${name} 标题`,
    description: `${name} 用于测试的用途说明，适用于同类任务。`,
    body: '1. 先读页面。\n2. 再整理结果。',
    origin: 'model' as const,
    session: 'session-1',
    ...overrides,
  };
}

describe('技能库读写', () => {
  it('写入后按名字读回，路径固定在 skills/<name>/SKILL.md', async () => {
    const result = await writeSkill(draft('store-round-trip'));
    expect(result).toMatchObject({ path: 'skills/store-round-trip/SKILL.md', created: true });
    expect(skillPath('store-round-trip')).toBe(result.path);

    const skill = await readSkill('store-round-trip');
    expect(skill).toMatchObject({
      name: 'store-round-trip',
      title: 'store-round-trip 标题',
      origin: 'model',
      session: 'session-1',
      enabled: true,
    });
    expect(skill?.body).toContain('先读页面');
  });

  it('同名再次写入是覆盖，返回 created=false', async () => {
    await writeSkill(draft('store-overwrite'));
    const again = await writeSkill(draft('store-overwrite', { body: '新的步骤' }));

    expect(again.created).toBe(false);
    expect((await readSkill('store-overwrite'))?.body).toBe('新的步骤');
  });

  it('覆盖不改写出身：来源与创建会话都沿用第一次的值', async () => {
    await writeSkill(draft('store-provenance', { origin: 'user', session: '' }));
    await writeSkill(
      draft('store-provenance', {
        origin: 'model',
        session: 'another-session',
        body: '被模型改过',
      }),
    );

    const skill = await readSkill('store-provenance');
    expect(skill?.body).toBe('被模型改过');
    expect(skill?.origin).toBe('user');
    expect(skill?.session).toBe('');
  });

  it('listSkills 能列出刚写的技能，停用后仍在列表里', async () => {
    await writeSkill(draft('store-listed'));

    const before = await listSkills();
    expect(before.map((skill) => skill.name)).toContain('store-listed');
    expect(before.find((skill) => skill.name === 'store-listed')?.enabled).toBe(true);

    await setSkillEnabled('store-listed', false);
    const after = await listSkills();
    const listed = after.find((skill) => skill.name === 'store-listed');
    expect(listed?.enabled).toBe(false);
  });

  it('删除后读不到，目录也一起收掉', async () => {
    await writeSkill(draft('store-removed'));
    expect(await removeSkill('store-removed')).toBe(true);
    expect(await readSkill('store-removed')).toBeNull();
  });

  it('非法名字与超长正文都被拒绝', async () => {
    await expect(writeSkill(draft('Bad Name'))).rejects.toMatchObject({
      code: 'invalid_name',
    });
    await expect(
      writeSkill(draft('store-bad-body', { body: '字'.repeat(SKILL_BODY_MAX_CHARS + 1) })),
    ).rejects.toMatchObject({ code: 'too_large' });
    await expect(
      writeSkill(draft('store-no-description', { description: '   ' })),
    ).rejects.toBeInstanceOf(SkillError);
  });

  it('技能不进「所有会话文件」列表，产物抽屉不会多出一组', async () => {
    await writeSkill(draft('store-hidden'));
    await putTextFile({
      sessionId: 'real-session',
      path: 'files/a.md',
      text: '正文',
      mime: 'text/markdown',
    });

    const groups = await listAllFiles();
    expect(groups.map((group) => group.sessionId)).not.toContain(LIBRARY_SCOPE);
    expect(groups.map((group) => group.sessionId)).toContain('real-session');
  });
});

describe('技能库变更通知', () => {
  it('写入、启停、删除各通知一次；失败或没删到东西不通知', async () => {
    const revisions: number[] = [];
    const unsubscribe = onSkillLibraryChanged(() => revisions.push(skillsRevision()));

    await writeSkill(draft('notify-write'));
    await setSkillEnabled('notify-write', false);
    await expect(writeSkill(draft('Bad Name'))).rejects.toBeInstanceOf(SkillError);
    await expect(removeSkill('notify-missing')).resolves.toBe(false);
    await removeSkill('notify-write');

    expect(revisions).toHaveLength(3);
    expect(revisions[2]).toBeGreaterThan(revisions[0] ?? 0);

    unsubscribe();
    await writeSkill(draft('notify-after-unsubscribe'));
    expect(revisions).toHaveLength(3);
  });
});
