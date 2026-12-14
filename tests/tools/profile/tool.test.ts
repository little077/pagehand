import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { TOOL_GATES } from '@/lib/agent/permission-gate';
import { listProfiles, removeProfile, writeProfile } from '@/lib/profile/store';
import { profileTool } from '@/lib/tools/profile';

async function clearProfiles(): Promise<void> {
  for (const profile of await listProfiles()) {
    await removeProfile(profile.name);
  }
}

function textOf(result: { content: unknown[] }): string {
  return (result.content[0] as { text: string }).text;
}

function profileGate() {
  const gate = TOOL_GATES.find((candidate) => candidate.toolName === 'profile');
  if (!gate) throw new Error('missing profile gate');
  return gate;
}

beforeEach(async () => {
  await clearProfiles();
});

describe('profile 工具', () => {
  it('没有档案时 read 返回 not_found，write 后能读回，list 能看到', async () => {
    const missing = await profileTool.execute(
      'c1',
      { action: 'read', name: 'job-hunt' },
      undefined,
    );
    expect(missing.isError).toBe(true);
    expect(missing.details.code).toBe('not_found');
    expect(textOf(missing)).toContain('没有档案');

    const written = await profileTool.execute(
      'c2',
      { action: 'write', name: 'job-hunt', content: '方向：前端\n年限：4 年' },
      undefined,
    );
    expect(written.isError).toBeUndefined();
    expect(textOf(written)).toContain('已保存档案「job-hunt」');

    const read = await profileTool.execute('c3', { action: 'read', name: 'job-hunt' }, undefined);
    expect(read.isError).toBeUndefined();
    expect(textOf(read)).toContain('方向：前端');
    expect(textOf(read)).toContain('用户确认过的长期资料');

    const list = await profileTool.execute('c4', { action: 'list' }, undefined);
    expect(textOf(list)).toContain('job-hunt');
    expect(list.details.total).toBe(1);
  });

  it('缺 name、空内容、非法名字都给出可行动错误', async () => {
    const noName = await profileTool.execute('c1', { action: 'read' }, undefined);
    expect(noName.details.code).toBe('missing_argument');

    const badName = await profileTool.execute(
      'c2',
      { action: 'write', name: 'Job Hunt', content: '内容' },
      undefined,
    );
    expect(badName.details.code).toBe('invalid_name');

    const empty = await profileTool.execute(
      'c3',
      { action: 'write', name: 'job-hunt', content: '   ' },
      undefined,
    );
    expect(empty.details.code).toBe('missing_argument');

    expect(await listProfiles()).toHaveLength(0);
  });

  it('delete 删除已存在的档案；不存在时返回 not_found', async () => {
    await writeProfile('job-hunt', '内容');
    const removed = await profileTool.execute(
      'c1',
      { action: 'delete', name: 'job-hunt' },
      undefined,
    );
    expect(removed.isError).toBeUndefined();
    expect(textOf(removed)).toContain('已删除档案');

    const again = await profileTool.execute(
      'c2',
      { action: 'delete', name: 'job-hunt' },
      undefined,
    );
    expect(again.isError).toBe(true);
    expect(again.details.code).toBe('not_found');
  });
});

describe('profile 门禁', () => {
  it('write / delete 要确认；read / list 与非法输入不弹卡片', async () => {
    const gate = profileGate();

    expect(
      (await gate.resolve({ action: 'read', name: 'job-hunt' }, 's-1')).requirement,
    ).toBeNull();
    expect((await gate.resolve({ action: 'list' }, 's-1')).requirement).toBeNull();
    expect(
      (await gate.resolve({ action: 'write', name: 'job-hunt' }, 's-1')).requirement,
    ).toBeNull();

    const write = await gate.resolve(
      { action: 'write', name: 'job-hunt', content: '方向：前端，4 年经验' },
      's-1',
    );
    expect(write.requirement?.title).toContain('保存档案「job-hunt」');
    expect(write.requirement?.reason).toContain('方向：前端');
    expect(write.requirement?.grant).toBeNull();

    // 覆盖已有档案时标题变成「覆盖」
    await writeProfile('job-hunt', '旧内容');
    const overwrite = await gate.resolve(
      { action: 'write', name: 'job-hunt', content: '新内容' },
      's-1',
    );
    expect(overwrite.requirement?.title).toContain('覆盖档案「job-hunt」');

    const remove = await gate.resolve({ action: 'delete', name: 'job-hunt' }, 's-1');
    expect(remove.requirement?.title).toContain('删除档案「job-hunt」');
    expect(remove.requirement?.grant).toBeNull();

    // 目标不存在时不弹卡片，交给工具报 not_found
    expect(
      (await gate.resolve({ action: 'delete', name: 'missing' }, 's-1')).requirement,
    ).toBeNull();
  });
});
