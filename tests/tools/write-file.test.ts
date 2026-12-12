import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { TOOL_GATES } from '@/lib/agent/permission-gate';
import { setReadScope } from '@/lib/tools/runtime';
import { writeFileTool } from '@/lib/tools/write-file';
import { readTextFile, statFile } from '@/lib/vfs/store';

afterEach(() => setReadScope(null));

async function resolveGate(toolName: string, args: unknown, sessionId: string) {
  const gate = TOOL_GATES.find((candidate) => candidate.toolName === toolName);
  if (!gate) throw new Error(`missing gate: ${toolName}`);
  return gate.resolve(args, sessionId);
}

function textOf(result: Awaited<ReturnType<typeof writeFileTool.execute>>): string {
  return (result.content[0] as { text: string }).text;
}

describe('write_file', () => {
  it('写入新文件后能读回，并返回 vfs 句柄', async () => {
    setReadScope('wf-new');

    const result = await writeFileTool.execute(
      'call-1',
      { path: 'files/攻略.md', content: '# 大兴安岭\n第一天：海拉尔。' },
      undefined,
    );

    expect(result.isError).toBeUndefined();
    expect(result.details).toMatchObject({ path: 'files/攻略.md', overwritten: false });
    const text = textOf(result);
    expect(text).toContain('vfs://wf-new/files/攻略.md');
    expect(text).toContain('read_file');

    const file = await readTextFile('wf-new', 'files/攻略.md');
    expect(file?.text).toContain('第一天');
  });

  it('同名再次写入时整体覆盖，并标注覆盖', async () => {
    setReadScope('wf-overwrite');

    await writeFileTool.execute('call-2', { path: 'files/a.md', content: '旧内容' }, undefined);
    const result = await writeFileTool.execute(
      'call-3',
      { path: 'files/a.md', content: '新内容' },
      undefined,
    );

    expect(result.details).toMatchObject({ overwritten: true });
    expect(textOf(result)).toContain('覆盖');
    const file = await readTextFile('wf-overwrite', 'files/a.md');
    expect(file?.text).toBe('新内容');
  });

  it('拒绝目录路径、向上穿越和缺少会话', async () => {
    setReadScope('wf-invalid');

    const dir = await writeFileTool.execute('call-4', { path: 'files/', content: 'x' }, undefined);
    expect(dir.isError).toBe(true);
    expect(textOf(dir)).toContain('不能以 / 结尾');

    const traversal = await writeFileTool.execute(
      'call-5',
      { path: '../escape.md', content: 'x' },
      undefined,
    );
    expect(traversal.isError).toBe(true);

    setReadScope(null);
    const noSession = await writeFileTool.execute(
      'call-6',
      { path: 'files/a.md', content: 'x' },
      undefined,
    );
    expect(noSession.isError).toBe(true);
    expect(textOf(noSession)).toContain('会话内');
  });

  it('不覆盖二进制文件', async () => {
    setReadScope('wf-binary');
    const { putBinaryFile } = await import('@/lib/vfs/store');
    await putBinaryFile({
      sessionId: 'wf-binary',
      path: 'files/a.png',
      data: 'AAAA',
      mime: 'image/png',
    });

    const result = await writeFileTool.execute(
      'call-7',
      { path: 'files/a.png', content: 'x' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('二进制');
    expect(await statFile('wf-binary', 'files/a.png')).not.toBeNull();
  });

  it('门禁只拦覆盖，不拦新文件', async () => {
    setReadScope('wf-gate');
    await writeFileTool.execute('call-8', { path: 'files/a.md', content: 'a' }, undefined);

    const fresh = await resolveGate('write_file', { path: 'files/b.md' }, 'wf-gate');
    expect(fresh.requirement).toBeNull();

    const overwrite = await resolveGate('write_file', { path: 'files/a.md' }, 'wf-gate');
    expect(overwrite.requirement?.title).toContain('覆盖');
    expect(overwrite.requirement?.grant).toBeNull();
  });
});
