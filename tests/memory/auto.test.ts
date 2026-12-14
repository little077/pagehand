import { describe, expect, it } from 'vitest';
import {
  buildExtractPrompt,
  buildOrganizePrompt,
  normalizeAutoOps,
  parseAutoOps,
  summarizeOps,
} from '@/lib/memory/auto';
import type { MemoryRecord } from '@/lib/memory/types';

function memory(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id: 'mem-1',
    content: '回答先给结论',
    kind: 'preference',
    scope: 'global',
    pinned: false,
    enabled: true,
    origin: 'user',
    source: null,
    normKey: 'k1',
    createdAt: 1,
    updatedAt: 1,
    lastUsedAt: null,
    useCount: 0,
    ...overrides,
  };
}

describe('解析模型返回的操作', () => {
  it('支持纯 JSON 与带代码围栏的 JSON', () => {
    expect(parseAutoOps('{"ops":[{"op":"disable","id":"a"}]}')).toEqual([
      { op: 'disable', id: 'a' },
    ]);
    expect(parseAutoOps('```json\n{"ops":[]}\n```')).toEqual([]);
  });

  it('前后有说明文字时截取 JSON', () => {
    const raw = '结果如下：\n{"ops":[{"op":"add","content":"只说中文"}]}\n请审阅';
    expect(parseAutoOps(raw)).toEqual([{ op: 'add', content: '只说中文' }]);
  });

  it('解析不出来时返回 null', () => {
    expect(parseAutoOps('没有 JSON')).toBeNull();
    expect(parseAutoOps('{"foo":1}')).toBeNull();
    expect(parseAutoOps('{bad json')).toBeNull();
  });
});

describe('校验与收敛操作', () => {
  const memories = [
    memory({ id: 'm1', content: '回答先给结论' }),
    memory({ id: 'm2', content: '先说结论再展开', normKey: 'k2' }),
    memory({ id: 'm3', content: '已停用的旧条目', enabled: false, normKey: 'k3' }),
  ];

  it('合法 add / update / merge / disable 通过；默认沿用目标记忆的 kind 与 scope', () => {
    const ops = normalizeAutoOps(
      [
        { op: 'add', content: '我只投 Agent 岗', kind: 'profile', scope: 'global' },
        { op: 'update', id: 'm1', content: '回答一律先给结论' },
        { op: 'merge', ids: ['m1', 'm2'], content: '回答先给结论再展开' },
        { op: 'disable', id: 'm2', reason: '已合并' },
      ],
      memories,
      { allowAdd: true, maxOps: 10 },
    );
    expect(ops).toEqual([
      { op: 'add', content: '我只投 Agent 岗', kind: 'profile', scope: 'global' },
      {
        op: 'update',
        id: 'm1',
        content: '回答一律先给结论',
        kind: 'preference',
        scope: 'global',
      },
      {
        op: 'merge',
        ids: ['m1', 'm2'],
        content: '回答先给结论再展开',
        kind: 'preference',
        scope: 'global',
      },
      { op: 'disable', id: 'm2', reason: '已合并' },
    ]);
  });

  it('丢掉敏感内容、未知或已停用的 id、少于一方的 merge 与非法操作', () => {
    const ops = normalizeAutoOps(
      [
        { op: 'add', content: '我的密码是 abc12345' },
        { op: 'update', id: 'missing', content: '改了' },
        { op: 'update', id: 'm3', content: '改停用的' },
        { op: 'merge', ids: ['m1'], content: '只有一条' },
        { op: 'merge', ids: ['m1', 'm3'], content: '含停用的' },
        { op: 'disable', id: 'missing' },
        { op: 'unknown', id: 'm1' },
        'not-an-object',
      ],
      memories,
      { allowAdd: true, maxOps: 10 },
    );
    expect(ops).toEqual([]);
  });

  it('整理不允许新增，并按上限截断', () => {
    expect(
      normalizeAutoOps(
        [
          { op: 'add', content: '新偏好' },
          { op: 'disable', id: 'm1' },
          { op: 'disable', id: 'm2' },
        ],
        memories,
        { allowAdd: false, maxOps: 1 },
      ),
    ).toEqual([{ op: 'disable', id: 'm1' }]);
  });
});

describe('提炼与整理提示词', () => {
  it('提炼提示带上本轮摘要与已有记忆 id，要求不置顶、最多三条', () => {
    const { system, user } = buildExtractPrompt({
      digest: {
        userText: '帮我整理简历',
        steps: [{ tool: 'read_page', ok: true, summary: '读取页面' }],
        answer: '已整理完',
        calls: 4,
      },
      memories: [memory()],
    });
    expect(system).toContain('JSON');
    expect(user).toContain('帮我整理简历');
    expect(user).toContain('read_page 成功');
    expect(user).toContain('[mem-1]');
    expect(user).toContain('回答先给结论');
    expect(user).toContain('不要置顶');
    expect(user).toContain('最多 3 个操作');
  });

  it('整理提示只允许合并 / 改写 / 停用，不新增', () => {
    const { user } = buildOrganizePrompt([
      memory(),
      memory({ id: 'mem-2', content: '先说结论再展开', normKey: 'k2' }),
    ]);
    expect(user).toContain('不要新增记忆');
    expect(user).toContain('[mem-1]');
    expect(user).toContain('[mem-2]');
    expect(user).toContain('最多 10 个操作');
  });
});

describe('整理日志摘要', () => {
  it('统计各类操作并生成可读明细', () => {
    const byId = new Map([['m1', { content: '旧口径' }]]);
    const result = summarizeOps(
      [
        { op: 'add', content: '我只投 Agent 岗', kind: 'profile', scope: 'global' },
        {
          op: 'merge',
          ids: ['m1', 'm2'],
          content: '回答先给结论',
          kind: 'preference',
          scope: 'global',
        },
        { op: 'disable', id: 'm1', reason: '过时' },
      ],
      byId,
    );
    expect(result.counts).toEqual({ add: 1, update: 0, merge: 1, disable: 1 });
    expect(result.summary).toBe('新增 1 条 · 合并 1 组 · 停用 1 条');
    expect(result.details).toEqual([
      '新增：我只投 Agent 岗',
      '合并 2 条 → 回答先给结论',
      '停用：旧口径（过时）',
    ]);
  });
});
