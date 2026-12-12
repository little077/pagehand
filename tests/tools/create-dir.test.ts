import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createDirTool } from '@/lib/tools/create-dir';
import { setReadScope } from '@/lib/tools/runtime';
import { putTextFile, statFile } from '@/lib/vfs/store';

afterEach(() => setReadScope(null));

function textOf(result: Awaited<ReturnType<typeof createDirTool.execute>>): string {
  return (result.content[0] as { text: string }).text;
}

describe('create_dir', () => {
  it('新建目录并提示怎么往里写、怎么搬文件', async () => {
    setReadScope('cd-new');

    const result = await createDirTool.execute('call-1', { path: 'files/大兴安岭攻略' }, undefined);

    expect(result.isError).toBeUndefined();
    expect(result.details).toMatchObject({ path: 'files/大兴安岭攻略', existed: false });
    expect(result.details.created).toEqual(['files', 'files/大兴安岭攻略']);
    expect(textOf(result)).toContain('已新建目录');
    expect(textOf(result)).toContain('move_file');
    expect((await statFile('cd-new', 'files/大兴安岭攻略'))?.kind).toBe('dir');
  });

  it('目录已存在时说明没有新建，而不是报错', async () => {
    setReadScope('cd-exists');
    await createDirTool.execute('call-2', { path: 'files/攻略' }, undefined);

    const result = await createDirTool.execute('call-3', { path: 'files/攻略' }, undefined);

    expect(result.isError).toBeUndefined();
    expect(result.details).toMatchObject({ existed: true, created: [] });
    expect(textOf(result)).toContain('本来就有');
  });

  it('拒绝以 / 结尾的路径', async () => {
    setReadScope('cd-slash');

    const result = await createDirTool.execute('call-4', { path: 'files/攻略/' }, undefined);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('不能以 / 结尾');
  });

  it('同名位置已经是文件时给出冲突原因', async () => {
    setReadScope('cd-conflict');
    await putTextFile({ sessionId: 'cd-conflict', path: 'files/report.md', text: 'x' });

    const result = await createDirTool.execute(
      'call-5',
      { path: 'files/report.md/sub' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('conflict');
    expect(textOf(result)).toContain('已经是一个文件');
  });

  it('不在会话里时拒绝执行', async () => {
    setReadScope(null);

    const result = await createDirTool.execute('call-6', { path: 'files/a' }, undefined);

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('no_session');
  });
});
