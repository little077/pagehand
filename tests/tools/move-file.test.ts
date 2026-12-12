import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { moveFileTool } from '@/lib/tools/move-file';
import { setReadScope } from '@/lib/tools/runtime';
import { makeDir, putTextFile, readTextFile, statFile } from '@/lib/vfs/store';

afterEach(() => setReadScope(null));

function textOf(result: Awaited<ReturnType<typeof moveFileTool.execute>>): string {
  return (result.content[0] as { text: string }).text;
}

describe('move_file', () => {
  it('改名后旧路径失效，新路径可读', async () => {
    setReadScope('mv-rename');
    await putTextFile({ sessionId: 'mv-rename', path: 'cache/download-1.md', text: '攻略正文' });

    const result = await moveFileTool.execute(
      'call-1',
      { from: 'cache/download-1.md', to: 'cache/大兴安岭.md' },
      undefined,
    );

    expect(result.isError).toBeUndefined();
    expect(result.details).toMatchObject({ kind: 'text', to: 'cache/大兴安岭.md' });
    expect(textOf(result)).toContain('旧路径');
    expect(await statFile('mv-rename', 'cache/download-1.md')).toBeNull();
    expect((await readTextFile('mv-rename', 'cache/大兴安岭.md'))?.text).toBe('攻略正文');
  });

  it('to 是已存在的目录时按原文件名放进去', async () => {
    setReadScope('mv-into-dir');
    await putTextFile({ sessionId: 'mv-into-dir', path: 'files/a.md', text: 'a' });
    await makeDir('mv-into-dir', 'files/攻略');

    const result = await moveFileTool.execute(
      'call-2',
      { from: 'files/a.md', to: 'files/攻略' },
      undefined,
    );

    expect(result.details).toMatchObject({
      to: 'files/攻略/a.md',
      intoDir: true,
    });
    expect(textOf(result)).toContain('按原文件名');
    expect((await readTextFile('mv-into-dir', 'files/攻略/a.md'))?.text).toBe('a');
  });

  it('整理整棵目录时带上里面的文件', async () => {
    setReadScope('mv-tree');
    await makeDir('mv-tree', 'files/攻略');
    await putTextFile({ sessionId: 'mv-tree', path: 'files/攻略/day-1.md', text: '1' });
    await putTextFile({ sessionId: 'mv-tree', path: 'files/攻略/day-2.md', text: '2' });

    const result = await moveFileTool.execute(
      'call-3',
      { from: 'files/攻略', to: 'archive/攻略' },
      undefined,
    );

    expect(result.details).toMatchObject({ kind: 'dir', files: 2 });
    expect(textOf(result)).toContain('2 个文件');
    expect((await readTextFile('mv-tree', 'archive/攻略/day-1.md'))?.text).toBe('1');
    expect(await statFile('mv-tree', 'files/攻略/day-1.md')).toBeNull();
  });

  it('目标已有文件时拒绝覆盖', async () => {
    setReadScope('mv-occupied');
    await putTextFile({ sessionId: 'mv-occupied', path: 'files/a.md', text: '旧' });
    await putTextFile({ sessionId: 'mv-occupied', path: 'files/b.md', text: '新' });

    const result = await moveFileTool.execute(
      'call-4',
      { from: 'files/a.md', to: 'files/b.md' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('conflict');
    expect((await readTextFile('mv-occupied', 'files/b.md'))?.text).toBe('新');
  });

  it('源不存在时提示先 list_files', async () => {
    setReadScope('mv-missing');

    const result = await moveFileTool.execute(
      'call-5',
      { from: 'files/none.md', to: 'files/other.md' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('not_found');
    expect(textOf(result)).toContain('list_files');
  });

  it('拒绝把目录移进自己的子目录', async () => {
    setReadScope('mv-loop');
    await makeDir('mv-loop', 'files/攻略');

    const result = await moveFileTool.execute(
      'call-6',
      { from: 'files/攻略', to: 'files/攻略/inner' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('conflict');
    expect(textOf(result)).toContain('它自己里面');
  });
});
