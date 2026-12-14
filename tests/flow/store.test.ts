import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DELIVERY_FLOW } from '@/lib/flow/defs';
import { approveFlowStage, createFlowRun, submitFlowStage } from '@/lib/flow/engine';
import { bindFlowChangeListener } from '@/lib/flow/publisher';
import {
  activeFlowRunForSession,
  clearFlowRuns,
  deleteFlowRun,
  deleteFlowsForSession,
  latestFlowRunForSession,
  listFlowRuns,
  readFlowRun,
  saveFlowRun,
} from '@/lib/flow/store';

beforeEach(async () => {
  await clearFlowRuns();
  bindFlowChangeListener(null);
});

async function seed(id: string, sessionId: string, title: string, now: number) {
  const created = createFlowRun(DELIVERY_FLOW, { id, title, sessionId, now });
  await saveFlowRun(created.run, created.event);
  return created.run;
}

describe('流程记录存储', () => {
  it('写入后能按 id 读回，事件随记录持久化', async () => {
    const run = await seed('run-a', 's-1', '求职：杭州', 100);
    expect(run.events).toHaveLength(1);

    const loaded = await readFlowRun('run-a');
    expect(loaded?.title).toBe('求职：杭州');
    expect(loaded?.events[0]?.type).toBe('start');
    expect(await readFlowRun('missing')).toBeNull();
  });

  it('列表按更新时间倒序，摘要不含阶段产出', async () => {
    await seed('run-old', 's-1', '旧流程', 100);
    await seed('run-new', 's-1', '新流程', 500);

    const list = await listFlowRuns();
    expect(list.map((item) => item.id)).toEqual(['run-new', 'run-old']);
    expect('stages' in (list[0] as object)).toBe(false);
    expect(list[0]?.currentStageTitle).toBe('澄清');
  });

  it('当前会话的流程：优先进行中，否则取最近一条', async () => {
    let run = await seed('run-1', 's-1', '一次', 100);
    for (const [index, stage] of run.stages.entries()) {
      const submitted = submitFlowStage(run, {
        stage: stage.id,
        summary: '摘要',
        highlights: ['要点'],
        output: '内容',
        now: 150 + index,
      });
      await saveFlowRun(submitted.run, submitted.event);
      const approved = approveFlowStage(submitted.run, { now: 160 + index });
      await saveFlowRun(approved.run, approved.event);
      run = approved.run;
    }
    expect(run.status).toBe('done');
    // 另一个会话里还有一条进行中的流程，不影响 s-1 的结果
    await seed('run-other', 's-2', '别的会话', 900);

    const latest = await latestFlowRunForSession('s-1');
    expect(latest?.id).toBe('run-1');
    expect(latest?.status).toBe('done');
    expect(await latestFlowRunForSession('s-none')).toBeNull();

    const activeRun = await seed('run-2', 's-1', '二次', 1000);
    expect((await activeFlowRunForSession('s-1'))?.id).toBe('run-2');
    expect((await latestFlowRunForSession('s-1'))?.id).toBe(activeRun.id);
  });

  it('每次保存都会把新事件发布给监听方（会话据此更新快照与 trace）', async () => {
    const seen: string[] = [];
    bindFlowChangeListener((run, event) => {
      seen.push(`${run.id}:${event?.type ?? 'none'}`);
    });

    const created = createFlowRun(DELIVERY_FLOW, {
      id: 'run-pub',
      title: '发布测试',
      sessionId: 's-1',
      now: 100,
    });
    await saveFlowRun(created.run, created.event);
    const submitted = submitFlowStage(created.run, {
      stage: 'clarify',
      summary: '摘要',
      highlights: ['要点'],
      output: '内容',
    });
    await saveFlowRun(submitted.run, submitted.event);

    expect(seen).toEqual(['run-pub:start', 'run-pub:submit']);
  });

  it('删除单条、按会话删除与清空', async () => {
    await seed('run-a', 's-1', '甲', 100);
    await seed('run-b', 's-1', '乙', 200);
    await seed('run-c', 's-2', '丙', 300);

    expect(await deleteFlowRun('run-a')).toBe(true);
    expect(await deleteFlowRun('run-a')).toBe(false);
    expect(await listFlowRuns()).toHaveLength(2);

    expect(await deleteFlowsForSession('s-1')).toBe(1);
    expect((await listFlowRuns()).map((item) => item.id)).toEqual(['run-c']);

    await clearFlowRuns();
    expect(await listFlowRuns()).toEqual([]);
  });
});
