import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { listFilesTool } from '@/lib/tools/list-files';
import { readFileTool } from '@/lib/tools/read-file';
import { setReadScope } from '@/lib/tools/runtime';
import { putBinaryFile, putTextFile } from '@/lib/vfs/store';

afterEach(() => setReadScope(null));

const LONG_TEXT = `${'第一段。'.repeat(800)}最后一段：退款时效七天。`;

describe('read_file', () => {
  it('默认读开头，并给出继续读的 offset', async () => {
    setReadScope('read-file-head');
    await putTextFile({ sessionId: 'read-file-head', path: 'files/long.md', text: LONG_TEXT });

    const result = await readFileTool.execute(
      'call-1',
      { path: 'files/long.md', limit: 20 },
      undefined,
    );

    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain('继续读');
    expect(text).toContain('offset: 20');
    expect(text).toContain('第一段。');
    expect(result.details).toMatchObject({ path: 'files/long.md', mode: 'head', hasMore: true });
  });

  it('range 按位置读，search 返回行号', async () => {
    setReadScope('read-file-range');
    await putTextFile({
      sessionId: 'read-file-range',
      path: 'files/policy.md',
      text: '退款政策第一条\n物流说明\n退款时效七天',
    });

    const range = await readFileTool.execute(
      'call-2',
      { path: 'files/policy.md', mode: 'range', offset: 4, limit: 4 },
      undefined,
    );
    expect((range.content[0] as { text: string }).text).toContain('第一条');

    const search = await readFileTool.execute(
      'call-3',
      { path: 'vfs://read-file-range/files/policy.md', mode: 'search', query: '退款' },
      undefined,
    );
    const text = (search.content[0] as { text: string }).text;
    expect(text).toContain('1: 退款政策第一条');
    expect(text).toContain('3: 退款时效七天');
  });

  it('找不到文件时列出当前会话已有文件', async () => {
    setReadScope('read-file-missing');
    await putTextFile({ sessionId: 'read-file-missing', path: 'files/a.md', text: 'a' });

    const result = await readFileTool.execute('call-4', { path: 'files/none.md' }, undefined);

    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('files/a.md');
  });

  it('二进制只回元信息，网页地址被拒', async () => {
    setReadScope('read-file-binary');
    await putBinaryFile({
      sessionId: 'read-file-binary',
      path: 'files/pixel.png',
      data: 'iVBORw0KGgo=',
      mime: 'image/png',
    });

    const binary = await readFileTool.execute('call-5', { path: 'files/pixel.png' }, undefined);
    expect((binary.content[0] as { text: string }).text).toContain('二进制');
    expect(binary.details).toMatchObject({ kind: 'binary' });

    const remote = await readFileTool.execute(
      'call-6',
      { path: 'https://example.com/a' },
      undefined,
    );
    expect(remote.isError).toBe(true);
    expect((remote.content[0] as { text: string }).text).toContain('fetch_url');
  });
});

describe('list_files', () => {
  it('空会话给出下一步，非空按路径列出', async () => {
    setReadScope('list-files-empty');
    const empty = await listFilesTool.execute('call-7', {}, undefined);
    expect(empty.details).toMatchObject({ count: 0 });
    expect((empty.content[0] as { text: string }).text).toContain('fetch_url');

    setReadScope('list-files-filled');
    await putTextFile({ sessionId: 'list-files-filled', path: 'files/a.md', text: 'a' });
    await putTextFile({ sessionId: 'list-files-filled', path: 'files/b.csv', text: 'b' });

    const filled = await listFilesTool.execute('call-8', { path: 'files' }, undefined);
    expect(filled.details).toMatchObject({ count: 2 });
    expect((filled.content[0] as { text: string }).text).toContain('files/a.md');
    expect((filled.content[0] as { text: string }).text).toContain('files/b.csv');
  });
});
