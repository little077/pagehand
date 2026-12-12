import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { setReadScope } from '@/lib/tools/runtime';
import { searchFilesTool } from '@/lib/tools/search-files';
import { makeDir, putBinaryFile, putTextFile } from '@/lib/vfs/store';

afterEach(() => setReadScope(null));

function textOf(result: Awaited<ReturnType<typeof searchFilesTool.execute>>): string {
  return (result.content[0] as { text: string }).text;
}

async function seed(sessionId: string) {
  await makeDir(sessionId, 'files/攻略');
  await putTextFile({
    sessionId,
    path: 'files/攻略/day-1.md',
    text: '第一天：海拉尔出发\n门票 130 元，网上买便宜 5 块\n住宿 200',
  });
  await putTextFile({
    sessionId,
    path: 'files/攻略/day-2.md',
    text: '第二天：阿尔山\n阿尔山门票 180 元',
  });
  await putTextFile({
    sessionId,
    path: 'cache/notes.md',
    text: '订单号 AB-1207\n门票已付',
  });
  await putBinaryFile({
    sessionId,
    path: 'cache/photo.png',
    data: 'AAAA',
    mime: 'image/png',
  });
}

describe('search_files', () => {
  it('按正文搜索时给出路径、行号和该行内容', async () => {
    setReadScope('sf-content');
    await seed('sf-content');

    const result = await searchFilesTool.execute('call-1', { query: '门票' }, undefined);

    expect(result.isError).toBeUndefined();
    expect(result.details.matchedFiles).toBe(3);
    expect(result.details.matches).toHaveLength(3);
    const text = textOf(result);
    expect(text).toContain('files/攻略/day-1.md');
    expect(text).toContain('2: 门票 130 元');
    expect(text).toContain('cache/notes.md');
  });

  it('默认不区分大小写，打开开关后才区分', async () => {
    setReadScope('sf-case');
    await seed('sf-case');

    const loose = await searchFilesTool.execute('call-2', { query: 'ab-1207' }, undefined);
    expect(loose.details.matches).toHaveLength(1);

    const strict = await searchFilesTool.execute(
      'call-3',
      { query: 'ab-1207', case_sensitive: true },
      undefined,
    );
    expect(strict.details.matches).toHaveLength(0);
    expect(textOf(strict)).toContain('区分大小写');
  });

  it('path 模式只按文件名和路径匹配，不读正文', async () => {
    setReadScope('sf-path');
    await seed('sf-path');

    const result = await searchFilesTool.execute(
      'call-4',
      { query: 'day-', mode: 'path' },
      undefined,
    );

    expect(result.details.matches).toEqual([]);
    expect(result.details.matchedFiles).toBe(2);
    expect(textOf(result)).toContain('files/攻略/day-1.md');
  });

  it('可以限定在某个目录下搜索', async () => {
    setReadScope('sf-scope');
    await seed('sf-scope');

    const result = await searchFilesTool.execute(
      'call-5',
      { query: '门票', path: 'files/攻略' },
      undefined,
    );

    expect(result.details.matchedFiles).toBe(2);
    expect(result.details.matches.every((match) => match.path.startsWith('files/攻略'))).toBe(true);
  });

  it('没有命中时给出下一步而不是空结果', async () => {
    setReadScope('sf-empty');
    await seed('sf-empty');

    const result = await searchFilesTool.execute('call-6', { query: '机票' }, undefined);

    expect(result.isError).toBeUndefined();
    expect(result.details.matches).toEqual([]);
    const text = textOf(result);
    expect(text).toContain('没有一行包含');
    expect(text).toContain('mode: "path"');
  });

  it('跳过二进制文件，不因为读不了而中断', async () => {
    setReadScope('sf-binary');
    await seed('sf-binary');

    const result = await searchFilesTool.execute('call-7', { query: 'AAAA' }, undefined);

    expect(result.details.matches).toEqual([]);
    expect(result.details.scanned).toBe(3);
  });

  it('会话外调用时拒绝', async () => {
    setReadScope(null);

    const result = await searchFilesTool.execute('call-8', { query: 'x' }, undefined);

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('no_session');
  });
});
