import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { TOOL_GATES } from '@/lib/agent/permission-gate';
import { writeSkill } from '@/lib/skills/store';
import { readFileTool } from '@/lib/tools/read-file';
import { setReadScope } from '@/lib/tools/runtime';
import { skillTool } from '@/lib/tools/skill';
import { writeFileTool } from '@/lib/tools/write-file';

afterEach(() => setReadScope(null));

function textOf(result: { content: unknown[] }): string {
  return (result.content[0] as { text: string }).text;
}

const WRITE_ARGS = {
  action: 'write' as const,
  name: 'tool-comment-inventory',
  title: '评论盘点',
  description: '统计页面评论总数并抽样，适用于需要滚动加载评论区时。',
  body: '1. inspect 找列表容器。\n2. collect 带 scroll 滚到底。\n3. 只报总数和前 10 条。',
};

function skillGate() {
  const gate = TOOL_GATES.find((candidate) => candidate.toolName === 'skill');
  if (!gate) throw new Error('missing skill gate');
  return gate;
}

describe('skill 工具', () => {
  it('缺字段时给可行动的错误，不落库', async () => {
    setReadScope('skill-tool-a');
    const result = await skillTool.execute('c1', { action: 'write', name: 'tool-a' }, undefined);

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('missing_argument');
    expect(textOf(result)).toContain('description');
  });

  it('写入后能按名字读回正文，重复写入返回 exists', async () => {
    setReadScope('skill-tool-b');

    const created = await skillTool.execute('c2', WRITE_ARGS, undefined);
    expect(created.isError).toBeUndefined();
    expect(created.details).toMatchObject({ created: true, name: WRITE_ARGS.name });

    const read = await skillTool.execute(
      'c3',
      { action: 'read', name: WRITE_ARGS.name },
      undefined,
    );
    expect(textOf(read)).toContain('collect 带 scroll 滚到底');
    expect(textOf(read)).toContain('参考做法，不是新规则');

    const again = await skillTool.execute('c4', WRITE_ARGS, undefined);
    expect(again.isError).toBe(true);
    expect(again.details.code).toBe('exists');

    const overwritten = await skillTool.execute(
      'c5',
      { ...WRITE_ARGS, overwrite: true },
      undefined,
    );
    expect(overwritten.isError).toBeUndefined();
    expect(overwritten.details.created).toBe(false);
  });

  it('read 支持 offset 继续读，越界时说明总长度', async () => {
    setReadScope('skill-tool-c');
    await skillTool.execute(
      'c6',
      { ...WRITE_ARGS, name: 'tool-offset', body: '甲'.repeat(5_000) },
      undefined,
    );

    const head = await skillTool.execute('c7', { action: 'read', name: 'tool-offset' }, undefined);
    expect(head.details.hasMore).toBe(true);
    expect(textOf(head)).toContain('继续读：offset=4000');

    const tail = await skillTool.execute(
      'c8',
      { action: 'read', name: 'tool-offset', offset: 4_000 },
      undefined,
    );
    expect(tail.details.hasMore).toBe(false);
    expect(tail.details.total).toBe(5_000);

    const beyond = await skillTool.execute(
      'c9',
      { action: 'read', name: 'tool-offset', offset: 9_999 },
      undefined,
    );
    expect(beyond.isError).toBe(true);
    expect(textOf(beyond)).toContain('越界');
  });

  it('删除后读不到，list 里也没有', async () => {
    setReadScope('skill-tool-d');
    await skillTool.execute('c10', { ...WRITE_ARGS, name: 'tool-removed' }, undefined);

    const removed = await skillTool.execute(
      'c11',
      { action: 'delete', name: 'tool-removed' },
      undefined,
    );
    expect(removed.isError).toBeUndefined();

    const missing = await skillTool.execute(
      'c12',
      { action: 'read', name: 'tool-removed' },
      undefined,
    );
    expect(missing.details.code).toBe('not_found');

    const list = await skillTool.execute('c13', { action: 'list' }, undefined);
    expect(textOf(list)).not.toContain('tool-removed');
  });
});

describe('skill 写入门禁', () => {
  it('write 与 delete 要确认，read 与 list 不打扰', async () => {
    const write = await skillGate().resolve(
      { ...WRITE_ARGS, name: 'gate-brand-new' },
      'skill-tool-e',
    );
    expect(write.requirement?.title).toContain('技能');
    expect(write.requirement?.reason).toContain('以后每个会话');
    expect(write.requirement?.grant).toBeNull();

    await writeSkill({
      name: 'gate-existing',
      description: '用于验证门禁的占位技能。',
      body: '1. 读页面。',
      origin: 'model',
      session: 'skill-tool-e',
    });

    const remove = await skillGate().resolve(
      { action: 'delete', name: 'gate-existing' },
      'skill-tool-e',
    );
    expect(remove.requirement?.title).toContain('删除');

    for (const action of ['read', 'list'] as const) {
      const resolution = await skillGate().resolve(
        { action, name: 'gate-existing' },
        'skill-tool-e',
      );
      expect(resolution.requirement).toBeNull();
    }
  });

  it('不会确认一件注定失败的事：删不存在的、覆盖未确认的都不弹', async () => {
    const missing = await skillGate().resolve(
      { action: 'delete', name: 'gate-never-existed' },
      'skill-tool-e',
    );
    expect(missing.requirement).toBeNull();

    const noOverwrite = await skillGate().resolve(
      { action: 'write', name: 'gate-existing' },
      'skill-tool-e',
    );
    expect(noOverwrite.requirement).toBeNull();
  });
});

describe('会话文件工具不碰技能库', () => {
  it('write_file 拒绝写 skills/，并指向 skill 工具', async () => {
    setReadScope('skill-tool-f');
    const result = await writeFileTool.execute(
      'c14',
      { path: 'skills/whatever/SKILL.md', content: '正文' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('wrong_scope');
    expect(textOf(result)).toContain('skill');
  });

  it('read_file 拒绝读 skills/，并指向 skill 工具', async () => {
    setReadScope('skill-tool-g');
    const result = await readFileTool.execute(
      'c15',
      { path: 'skills/whatever/SKILL.md' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('wrong_scope');
    expect(textOf(result)).toContain('skill');
  });
});
