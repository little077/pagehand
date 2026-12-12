import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { editFileTool } from '@/lib/tools/edit-file';
import { setReadScope } from '@/lib/tools/runtime';
import { putBinaryFile, putTextFile, readTextFile, statFile } from '@/lib/vfs/store';

afterEach(() => setReadScope(null));

function textOf(result: Awaited<ReturnType<typeof editFileTool.execute>>): string {
  return (result.content[0] as { text: string }).text;
}

describe('edit_file', () => {
  it('只替换指定片段，其余内容原样保留', async () => {
    setReadScope('ef-single');
    await putTextFile({
      sessionId: 'ef-single',
      path: 'files/报告.md',
      text: '# 报告\n出发日期：2024-10-03\n人数：3',
    });

    const result = await editFileTool.execute(
      'call-1',
      {
        path: 'files/报告.md',
        old_text: '出发日期：2024-10-03',
        new_text: '出发日期：2024-10-05',
      },
      undefined,
    );

    expect(result.isError).toBeUndefined();
    expect(result.details).toMatchObject({ replaced: 1, path: 'files/报告.md' });
    expect(result.details.snippet).toContain('2024-10-05');
    expect(textOf(result)).toContain('片段');
    const file = await readTextFile('ef-single', 'files/报告.md');
    expect(file?.text).toContain('# 报告');
    expect(file?.text).toContain('人数：3');
  });

  it('原文出现多次时拒绝，并提示加长或 replace_all', async () => {
    setReadScope('ef-many');
    await putTextFile({
      sessionId: 'ef-many',
      path: 'files/清单.md',
      text: '拿到后核实\n第一步\n拿到后核实\n第二步',
    });

    const result = await editFileTool.execute(
      'call-2',
      { path: 'files/清单.md', old_text: '拿到后核实', new_text: '已核实' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('not_unique');
    expect(textOf(result)).toContain('出现了 2 次');
    expect(textOf(result)).toContain('replace_all');
  });

  it('确认后可以一次替换全部出现处', async () => {
    setReadScope('ef-all');
    await putTextFile({
      sessionId: 'ef-all',
      path: 'files/清单.md',
      text: 'A 待办\nB 待办\nA 待办',
    });

    const result = await editFileTool.execute(
      'call-3',
      { path: 'files/清单.md', old_text: '待办', new_text: '完成', replace_all: true },
      undefined,
    );

    expect(result.details.replaced).toBe(3);
    expect((await readTextFile('ef-all', 'files/清单.md'))?.text).toBe('A 完成\nB 完成\nA 完成');
  });

  it('找不到原文时指向 read_file 的 search 模式', async () => {
    setReadScope('ef-miss');
    await putTextFile({ sessionId: 'ef-miss', path: 'files/a.md', text: '门票 130 元' });

    const result = await editFileTool.execute(
      'call-4',
      { path: 'files/a.md', old_text: '门票130元', new_text: '门票 150 元' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('no_match');
    expect(textOf(result)).toContain('mode: "search"');
  });

  it('新旧内容相同就直说不用改', async () => {
    setReadScope('ef-same');
    await putTextFile({ sessionId: 'ef-same', path: 'files/a.md', text: '内容' });

    const result = await editFileTool.execute(
      'call-5',
      { path: 'files/a.md', old_text: '内容', new_text: '内容' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('no_change');
  });

  it('二进制文件不能局部编辑', async () => {
    setReadScope('ef-binary');
    await putBinaryFile({
      sessionId: 'ef-binary',
      path: 'files/a.png',
      data: 'AAAA',
      mime: 'image/png',
    });

    const result = await editFileTool.execute(
      'call-6',
      { path: 'files/a.png', old_text: 'A', new_text: 'B' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('not_text');
  });

  it('编辑抓取来的文件时保留来源，仍算工作文件', async () => {
    setReadScope('ef-source');
    await putTextFile({
      sessionId: 'ef-source',
      path: 'files/page.md',
      text: '旧标题',
      source: 'fetch',
    });

    await editFileTool.execute(
      'call-7',
      { path: 'files/page.md', old_text: '旧标题', new_text: '新标题' },
      undefined,
    );

    const info = await statFile('ef-source', 'files/page.md');
    expect(info?.source).toBe('fetch');
  });

  it('文件不存在时提示用 write_file', async () => {
    setReadScope('ef-missing');

    const result = await editFileTool.execute(
      'call-8',
      { path: 'files/none.md', old_text: 'a', new_text: 'b' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('not_found');
    expect(textOf(result)).toContain('write_file');
  });
});
