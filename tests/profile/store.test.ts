import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  listProfiles,
  ProfileError,
  profileNameProblem,
  readProfile,
  removeProfile,
  writeProfile,
} from '@/lib/profile/store';
import { PROFILE_CONTENT_MAX_CHARS } from '@/lib/profile/types';

async function clearProfiles(): Promise<void> {
  for (const profile of await listProfiles()) {
    await removeProfile(profile.name);
  }
}

beforeEach(async () => {
  await clearProfiles();
});

describe('档案存储', () => {
  it('写入后能按名字读回并出现在列表里', async () => {
    const saved = await writeProfile('job-hunt', '  # 求职档案\n方向：前端\n  ');
    expect(saved.content).toBe('# 求职档案\n方向：前端');
    expect(saved.chars).toBe(saved.content.length);

    const loaded = await readProfile('job-hunt');
    expect(loaded?.content).toBe(saved.content);
    const list = await listProfiles();
    expect(list.map((item) => item.name)).toEqual(['job-hunt']);
    expect(list[0]?.chars).toBe(saved.content.length);
  });

  it('同名写入是整体覆盖，不累加', async () => {
    await writeProfile('job-hunt', '第一版');
    const second = await writeProfile('job-hunt', '第二版');
    expect(second.content).toBe('第二版');
    expect(await listProfiles()).toHaveLength(1);
    expect((await readProfile('job-hunt'))?.content).toBe('第二版');
  });

  it('非法名字、空内容、超长内容都被拒绝', async () => {
    expect(profileNameProblem('Job_Hunt')).not.toBeNull();
    expect(profileNameProblem('job-hunt')).toBeNull();

    for (const [run, code] of [
      [() => writeProfile('Bad Name', '内容'), 'invalid_name'],
      [() => writeProfile('job-hunt', '   '), 'empty'],
      [() => writeProfile('job-hunt', '甲'.repeat(PROFILE_CONTENT_MAX_CHARS + 1)), 'too_large'],
    ] as const) {
      try {
        await run();
        throw new Error('expected ProfileError');
      } catch (error) {
        expect(error).toBeInstanceOf(ProfileError);
        expect((error as ProfileError).code).toBe(code);
      }
    }
    expect(await listProfiles()).toHaveLength(0);
  });

  it('删除后读不到，重复删除返回 false', async () => {
    await writeProfile('job-hunt', '内容');
    expect(await removeProfile('job-hunt')).toBe(true);
    expect(await removeProfile('job-hunt')).toBe(false);
    expect(await readProfile('job-hunt')).toBeNull();
  });
});
