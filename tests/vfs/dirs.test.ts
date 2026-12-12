import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  listAllFiles,
  listFiles,
  makeDir,
  movePath,
  putBinaryFile,
  putTextFile,
  readTextFile,
  removeFile,
  statFile,
} from '@/lib/vfs/store';

describe('VFS 目录', () => {
  it('makeDir 补全上级，重复调用不报错', async () => {
    const sessionId = 'dir-make';
    const first = await makeDir(sessionId, 'files/攻略/day-1');
    expect(first.created).toEqual(['files', 'files/攻略', 'files/攻略/day-1']);
    expect(first.info.kind).toBe('dir');

    const again = await makeDir(sessionId, 'files/攻略');
    expect(again.created).toEqual([]);
    expect(again.info.kind).toBe('dir');
  });

  it('路径上已经有同名文件时拒绝当目录', async () => {
    const sessionId = 'dir-blocked';
    await putTextFile({ sessionId, path: 'files/report.md', text: 'x' });

    await expect(makeDir(sessionId, 'files/report.md/sub')).rejects.toThrow('已经是一个文件');
  });

  it('目录默认不进文件列表，includeDirs 才返回', async () => {
    const sessionId = 'dir-list';
    await makeDir(sessionId, 'files/攻略');
    await putTextFile({ sessionId, path: 'files/攻略/day-1.md', text: '第一天' });

    const files = await listFiles(sessionId);
    expect(files.map((file) => file.path)).toEqual(['files/攻略/day-1.md']);

    const withDirs = await listFiles(sessionId, { includeDirs: true });
    expect(withDirs.map((file) => file.path).sort()).toEqual([
      'files',
      'files/攻略',
      'files/攻略/day-1.md',
    ]);

    const all = await listAllFiles();
    const group = all.find((item) => item.sessionId === sessionId);
    expect(group?.files.map((file) => file.path)).toEqual(['files/攻略/day-1.md']);
  });

  it('移动单个文件后旧路径失效，新路径可读', async () => {
    const sessionId = 'dir-move-file';
    await putTextFile({ sessionId, path: 'cache/download-1.md', text: '内容' });
    await makeDir(sessionId, 'files/攻略');

    const result = await movePath(sessionId, 'cache/download-1.md', 'files/攻略/第一天.md');
    expect(result).toMatchObject({ kind: 'text', files: 1, dirs: 0 });
    expect(await statFile(sessionId, 'cache/download-1.md')).toBeNull();
    expect((await readTextFile(sessionId, 'files/攻略/第一天.md'))?.text).toBe('内容');
  });

  it('移动目录时子项路径一起更新', async () => {
    const sessionId = 'dir-move-tree';
    await makeDir(sessionId, 'files/a');
    await putTextFile({ sessionId, path: 'files/a/1.md', text: '一' });
    await putTextFile({ sessionId, path: 'files/a/2.md', text: '二' });

    const result = await movePath(sessionId, 'files/a', 'archive/a');
    expect(result).toMatchObject({ kind: 'dir', files: 2, dirs: 1 });
    expect(await statFile(sessionId, 'files/a')).toBeNull();
    expect(await statFile(sessionId, 'files/a/1.md')).toBeNull();
    expect((await readTextFile(sessionId, 'archive/a/1.md'))?.text).toBe('一');
    expect((await readTextFile(sessionId, 'archive/a/2.md'))?.text).toBe('二');
  });

  it('搬到新前缀时补齐缺失的上级目录', async () => {
    const sessionId = 'dir-move-parent';
    await putTextFile({ sessionId, path: 'files/x.md', text: 'x' });

    const result = await movePath(sessionId, 'files/x.md', 'out/2026/x.md');
    expect(result.createdDirs).toBe(2);
    expect((await statFile(sessionId, 'out'))?.kind).toBe('dir');
    expect((await statFile(sessionId, 'out/2026'))?.kind).toBe('dir');
  });

  it('拒绝把目录移进自己的子目录', async () => {
    const sessionId = 'dir-move-loop';
    await makeDir(sessionId, 'files/a');

    await expect(movePath(sessionId, 'files/a', 'files/a/inner')).rejects.toThrow('它自己里面');
  });

  it('目标已被占用时拒绝，不覆盖', async () => {
    const sessionId = 'dir-move-occupied';
    await putTextFile({ sessionId, path: 'files/a.md', text: '旧' });
    await putTextFile({ sessionId, path: 'files/b.md', text: '新' });

    await expect(movePath(sessionId, 'files/a.md', 'files/b.md')).rejects.toThrow('已经有文件');
    expect((await readTextFile(sessionId, 'files/b.md'))?.text).toBe('新');
  });

  it('空目录可删，非空目录拒绝并说明还剩几项', async () => {
    const sessionId = 'dir-remove';
    await makeDir(sessionId, 'files/empty');
    await makeDir(sessionId, 'files/full');
    await putTextFile({ sessionId, path: 'files/full/a.md', text: 'a' });
    await putBinaryFile({
      sessionId,
      path: 'files/full/a.png',
      data: 'AAAA',
      mime: 'image/png',
    });

    expect(await removeFile(sessionId, 'files/empty')).toBe(true);
    expect(await statFile(sessionId, 'files/empty')).toBeNull();

    await expect(removeFile(sessionId, 'files/full')).rejects.toThrow('2 项（2 个文件、0 个目录）');
    expect(await statFile(sessionId, 'files/full/a.md')).not.toBeNull();
  });
});
