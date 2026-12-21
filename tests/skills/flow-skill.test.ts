import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { renderSkillSection } from '@/lib/skills/catalog';
import { parseSkillFile, renderSkillFile } from '@/lib/skills/parse';
import { listSkills, readSkill, writeSkill } from '@/lib/skills/store';
import { SkillError } from '@/lib/skills/types';
import { setReadScope } from '@/lib/tools/runtime';
import { skillTool } from '@/lib/tools/skill';

function textOf(result: { content: unknown[] }): string {
  return (result.content[0] as { text: string }).text;
}

describe('技能绑定流程', () => {
  it('流程绑定随技能文件往返，已安装技能仍可读取', async () => {
    await writeSkill({
      name: 'flow-roundtrip',
      title: '带流程的技能',
      description: '测试流程绑定',
      body: '正文步骤',
      flow: 'delivery',
      origin: 'user',
      session: '',
    });
    const loaded = await readSkill('flow-roundtrip');
    expect(loaded?.flow).toBe('delivery');
    expect(loaded?.body).toBe('正文步骤');

    const raw = renderSkillFile({
      name: 'flow-roundtrip',
      title: '带流程的技能',
      description: '测试 flow 字段往返',
      body: '正文',
      flow: 'delivery',
      origin: 'user',
      session: '',
    });
    expect(raw).toContain('  flow: "delivery"');
    const parsed = parseSkillFile(raw, 'flow-roundtrip');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.skill.flow).toBe('delivery');
  });

  it('覆盖时不传 flow 保留原绑定；未知流程被拒绝', async () => {
    await writeSkill({
      name: 'flow-keep',
      title: '保留绑定',
      description: '测试覆盖时保留流程绑定',
      body: '第一版正文',
      flow: 'delivery',
      origin: 'user',
      session: '',
    });
    await writeSkill({
      name: 'flow-keep',
      title: '保留绑定',
      description: '测试覆盖时保留流程绑定',
      body: '第二版正文',
      origin: 'user',
      session: '',
    });
    const kept = await readSkill('flow-keep');
    expect(kept?.flow).toBe('delivery');
    expect(kept?.body).toBe('第二版正文');

    try {
      await writeSkill({
        name: 'flow-bad',
        title: '坏绑定',
        description: '绑定不存在的流程',
        body: '正文',
        flow: 'not-a-flow',
        origin: 'user',
        session: '',
      });
      throw new Error('expected SkillError');
    } catch (error) {
      expect(error).toBeInstanceOf(SkillError);
      expect((error as SkillError).code).toBe('invalid_flow');
    }
    expect(await readSkill('flow-bad')).toBeNull();
  });

  it('索引里带［流程技能］标记，skill read 时先要求 flow start', async () => {
    await writeSkill({
      name: 'flow-read',
      title: '流程读',
      description: '读带流程绑定的技能时给出流程要求',
      body: '正文步骤',
      flow: 'delivery',
      origin: 'user',
      session: '',
    });
    setReadScope('sess-flow-skill');
    const read = await skillTool.execute('c1', { action: 'read', name: 'flow-read' }, undefined);
    expect(textOf(read)).toContain('绑定了强制流程');
    expect(textOf(read)).toContain('flow action="start"');
    expect(textOf(read)).toContain('不得跳阶段');

    const section = renderSkillSection(await listSkills());
    expect(section).toContain('［流程技能］');
    setReadScope(null);
  });
});
