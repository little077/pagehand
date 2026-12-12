import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { TOOL_GATES } from '@/lib/agent/permission-gate';
import { deleteFileTool } from '@/lib/tools/delete-file';
import { setReadScope } from '@/lib/tools/runtime';
import { putTextFile, statFile } from '@/lib/vfs/store';

afterEach(() => setReadScope(null));

async function resolveGate(toolName: string, args: unknown, sessionId: string) {
  const gate = TOOL_GATES.find((candidate) => candidate.toolName === toolName);
  if (!gate) throw new Error(`missing gate: ${toolName}`);
  return gate.resolve(args, sessionId);
}

function textOf(result: Awaited<ReturnType<typeof deleteFileTool.execute>>): string {
  return (result.content[0] as { text: string }).text;
}

describe('delete_file', () => {
  it('删除已有文件后不再能查到', async () => {
    setReadScope('df-ok');
    await putTextFile({ sessionId: 'df-ok', path: 'files/tmp.md', text: '临时内容' });

    const result = await deleteFileTool.execute('call-1', { path: 'files/tmp.md' }, undefined);

    expect(result.isError).toBeUndefined();
    expect(result.details).toMatchObject({ path: 'files/tmp.md' });
    expect(await statFile('df-ok', 'files/tmp.md')).toBeNull();
    expect(textOf(result)).toContain('不可撤销');
  });

  it('文件不存在时列出当前会话已有文件', async () => {
    setReadScope('df-missing');
    await putTextFile({ sessionId: 'df-missing', path: 'files/a.md', text: 'a' });

    const result = await deleteFileTool.execute('call-2', { path: 'files/none.md' }, undefined);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('files/a.md');
  });

  it('没有会话时拒绝执行', async () => {
    setReadScope(null);
    const result = await deleteFileTool.execute('call-3', { path: 'files/a.md' }, undefined);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('会话内');
  });

  it('门禁只对存在的文件弹确认，且不提供长期授权', async () => {
    setReadScope('df-gate');
    await putTextFile({ sessionId: 'df-gate', path: 'files/a.md', text: 'a' });

    const present = await resolveGate('delete_file', { path: 'files/a.md' }, 'df-gate');
    expect(present.requirement?.title).toContain('删除');
    expect(present.requirement?.grant).toBeNull();

    const absent = await resolveGate('delete_file', { path: 'files/none.md' }, 'df-gate');
    expect(absent.requirement).toBeNull();
  });
});
