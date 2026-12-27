import 'fake-indexeddb/auto';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { InteractionBridge } from '@/lib/agent/interactions';
import { canReview, writeKeys } from '@/lib/agent/run-recovery';
import { collectInPage } from '@/lib/page/collect';
import type { SessionRecord } from '@/lib/sessions/record';
import * as storage from '@/lib/sessions/store';
import { resetTasks } from '@/lib/tools/task-board';
import { reply, setup } from './scripted-agent';

const { stream, inject } = vi.hoisted(() => ({ stream: vi.fn(), inject: vi.fn() }));
vi.mock('@earendil-works/pi-ai/api/openai-completions.lazy', () => ({
  openAICompletionsApi: () => ({ streamSimple: stream }),
}));
vi.mock('wxt/browser', async (original) => {
  const { browser } = await original<typeof import('wxt/browser')>();
  const tab = {
    id: 7,
    windowId: 1,
    active: true,
    status: 'complete',
    url: 'https://example.com/order',
  };
  return {
    browser: {
      ...browser,
      scripting: { executeScript: inject },
      tabs: { ...browser.tabs, query: async () => [tab], get: async () => tab },
    },
  };
});

const click = (id: string) => ({
  type: 'toolCall' as const,
  id,
  name: 'interact',
  arguments: { action: 'click', ref: 'e1' },
});
const page = (phase: string) => [
  {
    frameId: 0,
    result: {
      phase,
      ok: true,
      action: 'click',
      changed: true,
      target: { ref: 'e1', label: '提交订单', tag: 'button', role: 'button' },
      details: { verified: phase === 'act' },
      warnings: [],
      frame_url: 'https://example.com/order',
      url_before: 'https://example.com/order',
      url_after: 'https://example.com/order',
    },
  },
];
let commits: SessionRecord[];
let submits: number;
beforeEach(() => {
  fakeBrowser.reset();
  resetTasks();
  commits = [];
  submits = 0;
  const save = storage.writeSession;
  vi.spyOn(storage, 'writeSession').mockImplementation(async (record) => {
    await save(record);
    commits.push(structuredClone(record));
  });
  stream.mockReset().mockImplementation(() => reply('结束'));
  inject.mockReset().mockImplementation(async ({ args: [{ phase }] }) => {
    if (phase === 'act') submits++;
    return page(phase);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

async function restart(at: SessionRecord | undefined) {
  assert.isDefined(at);
  await storage.writeSession(at);
  await storage.saveCurrentSessionId(at.id);
  const fresh = setup('allow');
  stream.mockClear();
  await fresh.session.restore();
  expect(stream).not.toHaveBeenCalled();
  return fresh;
}

describe('外部操作在中断边界最多发出一次', () => {
  it('提交前已经持久化意图，同轮更换工具调用编号仍不能重发', async () => {
    const { session } = setup('allow');
    let before: SessionRecord | null = null;
    inject.mockImplementation(async ({ args: [{ phase }] }) => {
      if (phase === 'act') {
        before = await storage.readSession(session.snapshot().sessionId ?? '');
        submits++;
      }
      return page(phase);
    });
    stream.mockReturnValueOnce(reply('', click('a'))).mockReturnValueOnce(reply('', click('b')));
    await session.send('提交订单');
    expect(before).toMatchObject({ activeRun: { write: { tool: 'interact', state: 'pending' } } });
    expect(submits).toBe(1);
  });
  it.each(['pending', 'returned'])(
    '在 %s 检查点重启，读取可继续，换工具也不能写',
    async (state) => {
      const first = setup('allow');
      stream.mockReturnValueOnce(reply('', click('a')));
      await first.session.send('提交订单');
      expect(submits).toBe(1);
      const at = commits.find((c) => c.activeRun?.write?.state === state);
      const { session, messages } = await restart(at);
      const checkpoint = session.snapshot().recovery;
      assert.isOk(checkpoint);
      stream
        .mockReturnValueOnce(
          reply('', { type: 'toolCall', id: 'list', name: 'list_files', arguments: {} }),
        )
        .mockReturnValueOnce(reply('', click('retry')));
      await session.recover(checkpoint.id, 'resume');
      expect(session.items).toContainEqual(
        expect.objectContaining({ kind: 'tool', name: 'list_files', status: 'ok' }),
      );
      expect(submits).toBe(1);
      expect(session.snapshot().recovery?.write).toBeDefined();
      stream.mockReturnValueOnce(
        reply('', {
          type: 'toolCall',
          id: 'alt',
          name: 'execute_js',
          arguments: { code: 'return 1', label: '测试' },
        }),
      );
      await session.send('再试');
      expect(messages.some((m) => m.type === 'interaction_open')).toBe(false);
      expect(inject).toHaveBeenCalledTimes(2);
      await session.recover(checkpoint.id, 'release');
      expect(session.snapshot().recovery).toBeTruthy();
      const next = await restart(commits.at(-1));
      const current = next.session.snapshot().recovery;
      assert.isOk(current);
      await next.session.recover(current.id, 'release');
      expect(next.session.snapshot().recovery).toBeNull();
      expect(stream).not.toHaveBeenCalled();
      expect((await storage.readSession(at?.id ?? ''))?.activeRun).toBeUndefined();
      stream.mockReturnValueOnce(reply('', click('new')));
      await next.session.send('新订单');
      expect(next.messages.filter((m) => m.type === 'interaction_open')).toHaveLength(1);
      expect(submits).toBe(2);
    },
  );
  it('写检查点失败时按钮不会被点击', async () => {
    const { session, messages } = setup('allow');
    const save = storage.writeSession;
    const original = vi.mocked(save).getMockImplementation();
    assert.isDefined(original);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(save).mockImplementation(async (record) => {
      if (record.activeRun?.write) throw new Error('quota');
      await original(record);
    });
    stream.mockReturnValueOnce(reply('', click('a')));
    await session.send('提交订单');
    expect(submits).toBe(0);
    expect(messages.some((m) => m.type === 'error' && m.message.includes('检查点'))).toBe(true);
  });
  it('用户拒绝后没有执行意图，正常收尾后不自动恢复', async () => {
    const { session } = setup('deny');
    stream.mockReturnValueOnce(reply('', click('a')));
    await session.send('提交订单');
    expect(submits).toBe(0);
    expect(commits.some((c) => c.activeRun?.write)).toBe(false);
    const fresh = await restart(commits.at(-1));
    expect(fresh.session.snapshot().recovery).toBeNull();
  });
  it('已发出但页面失联时保留只读保护', async () => {
    const { session } = setup('allow');
    inject.mockResolvedValueOnce(page('probe')).mockRejectedValueOnce(new Error('disconnect'));
    stream
      .mockReturnValueOnce(reply('', click('a')))
      .mockReturnValueOnce(reply('', click('again')));
    await session.send('提交');
    expect(inject).toHaveBeenCalledTimes(2);
    expect(session.snapshot().recovery?.write?.state).toBe('unknown');
  });
});

it('仅有页面变化不能证明提交已成功，解除保护失败时仍然锁定', async () => {
  const { session } = setup('allow');
  const act = page('act');
  assert.isDefined(act[0]);
  act[0].result.details.verified = false;
  inject.mockResolvedValueOnce(page('probe')).mockResolvedValueOnce(act);
  stream.mockReturnValueOnce(reply('', click('initial')));
  await session.send('提交订单');
  const recovery = session.snapshot().recovery;
  assert.isOk(recovery);
  expect(recovery.write?.state).toBe('unknown');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(storage.writeSession).mockRejectedValueOnce(new Error('quota'));
  await session.recover(recovery.id, 'release');
  expect(session.snapshot().recovery?.id).toBe(recovery.id);
  stream.mockReturnValueOnce(reply('', click('retry')));
  await session.send('重新提交');
  expect(inject).toHaveBeenCalledTimes(2);
});

it('未答复的授权卡在恢复时作废，继续后必须重新确认', async () => {
  const first = setup('deny');
  stream.mockReturnValueOnce(reply('', click('a')));
  await first.session.send('提交订单');
  const saved = commits.find((c) =>
    c.items.some((i) => i.kind === 'interaction' && i.status === 'pending'),
  );
  const next = await restart(saved);
  expect(next.session.items.find((i) => i.kind === 'interaction')?.status).toBe('cancelled');
  const cp = next.session.snapshot().recovery;
  assert.isOk(cp);
  expect(cp.write).toBeUndefined();
  stream.mockReturnValueOnce(reply('', click('b')));
  await next.session.recover(cp.id, 'resume');
  expect(next.messages.filter((m) => m.type === 'interaction_open')).toHaveLength(1);
  expect(submits).toBe(1);
});

it('审批后的脚本在同一轮仅发出一次，更换 label 无效', async () => {
  const { session } = setup('allow');
  inject.mockResolvedValue([{ frameId: 0, result: { kind: 'value', text: 'ok' } }]);
  for (const id of ['1', '2'])
    stream.mockReturnValueOnce(
      reply('', {
        type: 'toolCall',
        id,
        name: 'execute_js',
        arguments: { code: 'return 1', label: id },
      }),
    );
  await session.send('核对数据');
  expect(inject).toHaveBeenCalledOnce();
  expect(commits.some((c) => c.activeRun?.write?.tool === 'execute_js')).toBe(true);
});

describe('只读任务断点', () => {
  it('采集后重启，沿用原快照和预算，双击继续也只启动一次', async () => {
    document.body.innerHTML = '<p>A</p><p>B</p><p>C</p>';
    inject.mockImplementation(async ({ args }) => [
      { frameId: 0, result: await collectInPage(args[0]) },
    ]);
    const first = setup();
    stream.mockReturnValueOnce(
      reply('', {
        type: 'toolCall',
        name: 'collect',
        id: 'collect1',
        arguments: { selector: 'p', limit: 2 },
      }),
    );
    await first.session.send('列出三条记录');
    const at = commits.find(
      (c) => c.activeRun && c.messages.some((m) => (m as { role: string }).role === 'toolResult'),
    );
    const { session, messages } = await restart(at);
    const cp = session.snapshot().recovery;
    assert.isOk(cp);
    const step = session.items.find((i) => i.kind === 'tool');
    assert.isDefined(step);
    const { snapshotId } = step.details as { snapshotId: string };
    expect(snapshotId).toBeTruthy();
    document.body.replaceChildren();
    stream.mockReturnValueOnce(
      reply('', {
        type: 'toolCall',
        name: 'collect',
        id: 'collect2',
        arguments: { snapshot_id: snapshotId, offset: 2, limit: 2 },
      }),
    );
    await Promise.all([session.recover(cp.id, 'resume'), session.recover(cp.id, 'resume')]);
    expect(JSON.stringify(stream.mock.calls[0]?.[1].messages)).toContain('原快照');
    expect(
      session.items.find((i) => i.kind === 'tool' && i.toolCallId === 'collect2'),
    ).toMatchObject({ status: 'ok', details: { returned: 1, offset: 2 } });
    expect(inject).toHaveBeenCalledOnce();
    expect(messages.find((m) => m.type === 'run_end')?.info.calls).toBe(3);
    expect(commits.at(-1)?.activeRun).toBeUndefined();
  });
  it('预算耗尽不重新请求，用户主动停止不留下待继续标志', async () => {
    const first = setup();
    await first.session.send('查一下');
    const { session } = await restart(commits.find((c) => c.activeRun?.calls === 1));
    session.setRunLimits({ enabled: true, maxIterations: 1 });
    await session.recover(session.snapshot().recovery?.id ?? '', 'resume');
    expect(stream).not.toHaveBeenCalled();
    const run = session.send('新任务');
    session.abort();
    await run;
    expect(commits.at(-1)?.activeRun).toBeUndefined();
  });
});

it('只读保护拒绝危险备用路径，写操作键不受参数顺序影响', () => {
  expect(canReview('chrome_api', { namespace: 'bookmarks', method: 'batch' })).toBe(false);
  expect(canReview('chrome_api', { namespace: 'bookmarks', method: 'getTree' })).toBe(true);
  expect(canReview('collect', { scroll: { to: 'next' } })).toBe(false);
  expect(canReview('execute_js', {})).toBe(false);
  expect(canReview('new_tool', {})).toBe(false);
  const remove = { method: 'remove', args: ['1'] };
  const single = writeKeys('chrome_api', { namespace: 'bookmarks', ...remove });
  expect(writeKeys('chrome_api', { ...remove, namespace: 'bookmarks' })).toEqual(single);
  expect(
    writeKeys('chrome_api', {
      namespace: 'bookmarks',
      method: 'batch',
      args: [{ ops: [remove, remove] }],
    }),
  ).toEqual([...single, ...single]);
});

it('未绑定检查点存储时不放行高风险提交', async () => {
  const bridge = new InteractionBridge({ open: () => '', settle: () => {} });
  expect(await bridge.beforeSubmit('a', 'target')).toContain('已阻止');
});

describe('循环中的恢复策略', () => {
  it('同一普通点击两次无效，后续被拦截的点击也计入循环', async () => {
    inject.mockImplementation(async ({ args: [{ phase }] }) => {
      const [outcome] = page(phase);
      assert.isDefined(outcome);
      return [
        {
          frameId: 0,
          result: {
            ...outcome.result,
            target: { ...outcome.result.target, label: '查看更多' },
            changed: false,
            details: {},
            message: '未变化',
          },
        },
      ];
    });
    const { session, messages } = setup('allow');
    for (let i = 0; i < 4; i++) stream.mockReturnValueOnce(reply('', click(String(i))));
    await session.send('查看更多信息');
    expect(inject.mock.calls.filter(([request]) => request.args[0].phase === 'act')).toHaveLength(
      2,
    );
    expect(stream).toHaveBeenCalledTimes(4);
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('stuck');
  });

  it('恢复到未确认的提交后，只建议核对，拒绝重复点击', async () => {
    const first = setup('allow');
    stream.mockReturnValueOnce(reply('', click('once')));
    await first.session.send('提交订单');
    const { session } = await restart(commits.find((c) => c.activeRun?.write?.state === 'pending'));
    const cp = session.snapshot().recovery;
    assert.isOk(cp);
    for (let i = 0; i < 3; i++) {
      stream.mockReturnValueOnce(
        reply('', { type: 'toolCall', id: `check${i}`, name: 'list_files', arguments: {} }),
      );
    }
    stream.mockReturnValueOnce(reply('', click('retry')));
    await session.recover(cp.id, 'resume');
    expect(JSON.stringify(stream.mock.calls[3]?.[1].messages)).toContain(
      '【恢复建议】近期操作没有新证据。上次操作可能已生效',
    );
    expect(submits).toBe(1);
    expect(session.snapshot().recovery?.write).toBeDefined();
  });

  it('相同列表产生不同快照，按提示续读后取得最后一条，不必再访问页面', async () => {
    document.body.innerHTML = '<p>A</p><p>B</p><p>C</p>';
    inject.mockImplementation(async ({ args }) => [
      { frameId: 0, result: await collectInPage(args[0]) },
    ]);
    const { session, messages } = setup();
    for (let i = 0; i < 3; i++) {
      stream.mockReturnValueOnce(
        reply('', {
          type: 'toolCall',
          id: `first${i}`,
          name: 'collect',
          arguments: { selector: 'p', limit: 2 },
        }),
      );
    }
    stream.mockImplementationOnce(() => {
      const item = session.items.find((i) => i.kind === 'tool' && i.toolCallId === 'first2');
      assert(item?.kind === 'tool');
      const { snapshotId } = item.details as { snapshotId: string };
      document.body.replaceChildren();
      return reply('', {
        type: 'toolCall',
        id: 'last',
        name: 'collect',
        arguments: { snapshot_id: snapshotId, offset: 2, limit: 2 },
      });
    });
    await session.send('读取三条记录');
    expect(JSON.stringify(stream.mock.calls[3]?.[1].messages)).toMatch(
      /【恢复建议】[^】]*offset=2/,
    );
    expect(session.items.find((i) => i.kind === 'tool' && i.toolCallId === 'last')).toMatchObject({
      status: 'ok',
      details: { sample: [{ text: 'C' }] },
    });
    expect(inject).toHaveBeenCalledTimes(3);
    expect(messages.some((m) => m.type === 'trace' && m.entry.title === '已获得新信息')).toBe(true);
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('completed');
  });

  it('同一工具连续采集七页，只有第四行变化也不误停', async () => {
    let page = 0;
    inject.mockImplementation(async ({ args }) => {
      document.body.innerHTML = `<p>A</p><p>B</p><p>C</p><p>${++page}</p>`;
      return [{ frameId: 0, result: await collectInPage(args[0]) }];
    });
    const { session, messages } = setup();
    for (let i = 0; i < 7; i++) {
      stream.mockReturnValueOnce(
        reply('', {
          type: 'toolCall',
          id: `page${i}`,
          name: 'collect',
          arguments: { selector: 'p' },
        }),
      );
    }
    await session.send('读七页');
    expect(page).toBe(7);
    expect(JSON.stringify(stream.mock.calls[7]?.[1].messages)).not.toContain('【恢复建议】');
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('completed');
  });

  it('反复更换无效选择器，仅发一次重新定位建议，第四次失败停止', async () => {
    document.body.innerHTML = '<p>A</p>';
    inject.mockImplementation(async ({ args }) => [
      { frameId: 0, result: await collectInPage(args[0]) },
    ]);
    const { session, messages } = setup();
    for (let i = 0; i < 4; i++) {
      stream.mockReturnValueOnce(
        reply('', {
          type: 'toolCall',
          id: `miss${i}`,
          name: 'collect',
          arguments: { selector: `.missing${i}` },
        }),
      );
    }
    await session.send('查找条目');
    expect(
      JSON.stringify(stream.mock.calls[3]?.[1].messages).match(/【恢复建议】[^】]*?inspect/g),
    ).toHaveLength(1);
    expect(inject).toHaveBeenCalledTimes(4);
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('stuck');
  });
});

it('跨批候选去重并从检查点重建进度，候选达标不能代替交付文件', async () => {
  const pages = ['<p>A</p><p>B</p>', '<p>B</p><p>C</p>'];
  inject.mockImplementation(async ({ args }) => {
    document.body.innerHTML = pages.shift() ?? '';
    return [{ frameId: 0, result: await collectInPage(args[0]) }];
  });
  const first = setup();
  const collect = (id: string) =>
    reply('', { type: 'toolCall', id, name: 'collect', arguments: { selector: 'p' } });
  stream.mockReturnValueOnce(collect('one'));
  await first.session.send('采集 3 条，保存 CSV');
  const at = commits.find(
    (c) => c.activeRun && c.messages.some((m) => (m as { role?: string }).role === 'toolResult'),
  );
  const { session, messages } = await restart(at);
  const cp = session.snapshot().recovery;
  assert.isOk(cp);
  stream.mockReturnValueOnce(collect('two'));
  await session.recover(cp.id, 'resume');
  expect(JSON.stringify(stream.mock.calls[0]?.[1].messages.at(-1))).toContain('跨批去重候选 2 条');
  expect(messages.some((m) => m.type === 'run_progress' && m.delivery?.candidates === 3)).toBe(
    true,
  );
  expect(messages.find((m) => m.type === 'run_end')?.info.outcome?.delivery).toMatchObject({
    expected: 3,
    candidates: 3,
    check: { status: 'missing', rows: null },
  });
  expect(inject).toHaveBeenCalledTimes(2);
});
