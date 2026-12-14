import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { renderSkillSection } from '@/lib/skills/catalog';
import { parseSkillFile, renderSkillFile } from '@/lib/skills/parse';
import { listSkills, readSkill, writeSkill } from '@/lib/skills/store';
import { JOB_HUNT_TEMPLATE, templateProblem } from '@/lib/skills/templates';
import { SkillError } from '@/lib/skills/types';
import { setReadScope } from '@/lib/tools/runtime';
import { skillTool } from '@/lib/tools/skill';

function textOf(result: { content: unknown[] }): string {
  return (result.content[0] as { text: string }).text;
}

describe('技能绑定流程', () => {
  it('内置「求职投递」模板在限制内，并绑定 delivery 流程', () => {
    expect(templateProblem(JOB_HUNT_TEMPLATE)).toBeNull();
    expect(JOB_HUNT_TEMPLATE.flow).toBe('delivery');
    // 索引里描述只留 80 字，关键触发词要在前面
    expect([...JOB_HUNT_TEMPLATE.description].length).toBeLessThanOrEqual(80);
    expect(JOB_HUNT_TEMPLATE.description).toContain('找岗位');
    expect(JOB_HUNT_TEMPLATE.body).toContain('flow action="start"');
    expect(JOB_HUNT_TEMPLATE.body).toContain('profile action="read"');
    expect(JOB_HUNT_TEMPLATE.body).toContain('job-hunt');
    // 简历先上传（多种格式、走上传卡片），读完再问确认问题
    expect(JOB_HUNT_TEMPLATE.body).toContain('ask_file');
    expect(JOB_HUNT_TEMPLATE.body).toContain('上传简历文件');
    expect(JOB_HUNT_TEMPLATE.body).not.toContain('拖进下面输入框');
    // 确认卡片只看要点；完整产出折叠
    expect(JOB_HUNT_TEMPLATE.body).toContain('highlights');
    expect(JOB_HUNT_TEMPLATE.body).toContain('不要把整张表');
    // 公司背景 / 面试情报必须先 ask_user 问，并写清查什么
    expect(JOB_HUNT_TEMPLATE.body).toContain('要不要查公司背景');
    expect(JOB_HUNT_TEMPLATE.body).toContain('web_search');
    expect(JOB_HUNT_TEMPLATE.body).toContain('面试可能问什么');
    expect(JOB_HUNT_TEMPLATE.body).toContain('搜索摘要，未核实');
    expect(JOB_HUNT_TEMPLATE.body).toContain('每题最多 4 个选项');
    // 同页点左侧卡片读右侧详情，禁止为详情 / 关键词新开标签页
    expect(JOB_HUNT_TEMPLATE.body).toContain('div.job-detail-container');
    expect(JOB_HUNT_TEMPLATE.body).toContain('a.job-name');
    expect(JOB_HUNT_TEMPLATE.body).toContain('too_many_tabs');
    expect(JOB_HUNT_TEMPLATE.body).toContain('不要 `tab open` 岗位详情链接');
    // 公司背景要查深、写进交付文件靠前位置；多个短查询批量并行搜
    expect(JOB_HUNT_TEMPLATE.body).toContain('每家做 2–10 次');
    expect(JOB_HUNT_TEMPLATE.body).toContain('参保人数');
    expect(JOB_HUNT_TEMPLATE.body).toContain('与 BOSS 宣传是否一致');
    expect(JOB_HUNT_TEMPLATE.body).toContain('公司背景速览表');
    expect(JOB_HUNT_TEMPLATE.body).toContain('queries');
    expect(JOB_HUNT_TEMPLATE.body).toContain('批量并行搜');
    expect(JOB_HUNT_TEMPLATE.body).toContain('最多 3 个后台标签页');
  });

  it('模板能写入技能库，flow 字段随 frontmatter 往返', async () => {
    const result = await writeSkill({
      name: JOB_HUNT_TEMPLATE.name,
      title: JOB_HUNT_TEMPLATE.title,
      description: JOB_HUNT_TEMPLATE.description,
      body: JOB_HUNT_TEMPLATE.body,
      flow: JOB_HUNT_TEMPLATE.flow,
      origin: 'user',
      session: '',
    });
    expect(result.created).toBe(true);

    const loaded = await readSkill(JOB_HUNT_TEMPLATE.name);
    expect(loaded?.flow).toBe('delivery');
    expect(loaded?.title).toBe('求职投递');
    expect(loaded?.body).toContain('阶段 5 · 交付');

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
