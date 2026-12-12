import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  fileExists,
  listAllFiles,
  listFiles,
  putBinaryFile,
  putTextFile,
  readBinaryFile,
  readTextFile,
  readTextRange,
  removeFile,
  removeSessionFiles,
  searchTextFile,
  statFile,
} from '@/lib/vfs/store';

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('VFS 存储', () => {
  it('写入文本后能整段读回，并按范围回读', async () => {
    const sessionId = 'vfs-text';
    const info = await putTextFile({
      sessionId,
      path: '/files/notes.md',
      text: '第一行：退款政策\n第二行：物流说明\n第三行：退款时效',
      mime: 'text/markdown',
    });

    expect(info.path).toBe('files/notes.md');
    expect(info.kind).toBe('text');
    expect(info.source).toBe('model');

    const file = await readTextFile(sessionId, 'files/notes.md');
    expect(file?.text).toContain('退款政策');

    const range = await readTextRange(sessionId, 'files/notes.md', 0, 6);
    expect(range?.text).toBe('第一行：退款');
    expect(range?.hasMore).toBe(true);

    const deep = await readTextRange(sessionId, 'files/notes.md', 10_000, 6);
    expect(deep?.text).toBe('');
    expect(deep?.hasMore).toBe(false);
  });

  it('同一段内容被两个路径引用时，删掉一个不影响另一个', async () => {
    const sessionId = 'vfs-dedupe';
    const text = '完全相同的原文';
    await putTextFile({ sessionId, path: 'files/a.txt', text });
    await putTextFile({ sessionId, path: 'files/b.txt', text });

    expect(await removeFile(sessionId, 'files/a.txt')).toBe(true);
    expect(await fileExists(sessionId, 'files/a.txt')).toBe(false);
    expect((await readTextFile(sessionId, 'files/b.txt'))?.text).toBe(text);
  });

  it('覆盖写保留创建时间、更新修改时间', async () => {
    const sessionId = 'vfs-overwrite';
    const first = await putTextFile({ sessionId, path: 'files/a.txt', text: 'v1' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await putTextFile({ sessionId, path: 'files/a.txt', text: 'v2' });

    expect(second.createdAt).toBe(first.createdAt);
    expect(second.updatedAt).toBeGreaterThan(first.updatedAt);
    expect((await readTextFile(sessionId, 'files/a.txt'))?.text).toBe('v2');
  });

  it('按关键词搜索返回行号', async () => {
    const sessionId = 'vfs-search';
    await putTextFile({
      sessionId,
      path: 'files/policy.md',
      text: '退款政策第一条\n物流说明\n退款时效七天',
    });
    const result = await searchTextFile(sessionId, 'files/policy.md', '退款');
    expect(result?.matches).toHaveLength(2);
    expect(result?.matches[0]).toEqual({ line: 1, text: '退款政策第一条' });
    expect(result?.matches[1]?.line).toBe(3);
  });

  it('二进制按二进制读，按文本读会报错', async () => {
    const sessionId = 'vfs-binary';
    const info = await putBinaryFile({
      sessionId,
      path: 'files/pixel.png',
      data: PNG_BASE64,
      mime: 'image/png',
      source: 'fetch',
    });
    expect(info.kind).toBe('binary');
    expect(info.bytes).toBe(70);

    const file = await readBinaryFile(sessionId, 'files/pixel.png');
    expect(file?.data).toBe(PNG_BASE64);
    await expect(readTextFile(sessionId, 'files/pixel.png')).rejects.toThrow('二进制');
  });

  it('列文件支持目录前缀、按修改时间倒序、截断上限', async () => {
    const sessionId = 'vfs-list';
    await putTextFile({ sessionId, path: 'files/a.txt', text: 'a' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await putTextFile({ sessionId, path: 'files/sub/b.txt', text: 'b' });
    await putTextFile({ sessionId, path: 'other/c.txt', text: 'c' });

    const all = await listFiles(sessionId);
    expect(all).toHaveLength(3);

    const underFiles = await listFiles(sessionId, { path: 'files' });
    expect(underFiles.map((file) => file.path)).toEqual(['files/sub/b.txt', 'files/a.txt']);

    const limited = await listFiles(sessionId, { limit: 1 });
    expect(limited).toHaveLength(1);
  });

  it('找不到的路径返回 null，不抛错', async () => {
    expect(await statFile('missing', 'files/none.txt')).toBeNull();
    expect(await readTextFile('missing', 'files/none.txt')).toBeNull();
    expect(await removeFile('missing', 'files/none.txt')).toBe(false);
  });

  it('清理会话时只删这个会话的文件', async () => {
    await putTextFile({ sessionId: 'vfs-clean-a', path: 'files/a.txt', text: 'a' });
    await putTextFile({ sessionId: 'vfs-clean-b', path: 'files/b.txt', text: 'b' });

    await removeSessionFiles('vfs-clean-a');
    expect(await listFiles('vfs-clean-a')).toHaveLength(0);
    expect(await listFiles('vfs-clean-b')).toHaveLength(1);
  });

  it('按会话分组列出全部文件，组内按更新时间倒序', async () => {
    await putTextFile({ sessionId: 'vfs-all-a', path: 'files/a1.md', text: 'a1' });
    await putTextFile({ sessionId: 'vfs-all-a', path: 'files/a2.md', text: 'a2' });
    await putTextFile({ sessionId: 'vfs-all-b', path: 'files/b1.md', text: 'b1' });

    const groups = await listAllFiles();
    const a = groups.find((group) => group.sessionId === 'vfs-all-a');
    const b = groups.find((group) => group.sessionId === 'vfs-all-b');

    expect(a?.files.map((file) => file.path).sort()).toEqual(['files/a1.md', 'files/a2.md']);
    expect(a?.files.map((file) => file.updatedAt)).toEqual(
      [...(a?.files.map((file) => file.updatedAt) ?? [])].sort((x, y) => y - x),
    );
    expect(b?.files.map((file) => file.path)).toEqual(['files/b1.md']);
  });
});
