import {
  CheckCircle2,
  Circle,
  GitBranch,
  Loader2,
  MessageCircleQuestion,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import type {
  FlowEventType,
  FlowRun,
  FlowRunStatus,
  FlowStageState,
  FlowSummary,
} from '@/lib/flow/types';
import { FLOW_EVENT_LABEL } from '@/lib/flow/types';
import { cn } from '@/lib/utils';
import { MarkdownOutput } from './MarkdownOutput';

interface FlowSheetProps {
  open: boolean;
  currentFlow: FlowRun | null;
  flows: FlowSummary[];
  flowsLoading: boolean;
  detail: FlowRun | null;
  detailLoading: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onOpenRun: (id: string) => void;
  onDeleteRun: (id: string) => void;
}

const RUN_STATUS: Record<FlowRunStatus, { label: string; cls: string }> = {
  active: { label: '进行中', cls: 'border-brand/30 bg-brand/[0.07] text-brand-strong' },
  done: { label: '已完成', cls: 'border-success/30 bg-success/[0.08] text-success' },
  cancelled: { label: '已终止', cls: 'border-line bg-surface text-ink-soft' },
};

const STAGE_STATUS: Record<FlowStageState['status'], { label: string; cls: string }> = {
  pending: { label: '未开始', cls: 'text-ink-faint' },
  active: { label: '进行中', cls: 'border-brand/30 bg-brand/[0.07] text-brand-strong' },
  waiting: { label: '等待你确认', cls: 'border-warning/30 bg-warning/[0.08] text-warning' },
  approved: { label: '已通过', cls: 'border-success/30 bg-success/[0.08] text-success' },
};

const EVENT_DOT: Record<FlowEventType, string> = {
  start: 'bg-brand',
  submit: 'bg-brand',
  approve: 'bg-success',
  revise: 'bg-warning',
  note: 'bg-ink-faint',
  reopen: 'bg-warning',
  cancel: 'bg-danger',
};

function formatTime(at: number): string {
  return new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function StageIcon({ status }: { status: FlowStageState['status'] }) {
  if (status === 'approved') return <CheckCircle2 size={12} className="text-success" />;
  if (status === 'waiting') return <MessageCircleQuestion size={12} className="text-warning" />;
  if (status === 'active') return <Loader2 size={12} className="text-brand" />;
  return <Circle size={12} className="text-ink-faint" />;
}

function FlowDetail({
  flow,
  expanded,
  confirmDelete,
  onToggleStage,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
}: {
  flow: FlowRun;
  expanded: string | null;
  confirmDelete: boolean;
  onToggleStage: (stageId: string | null) => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}) {
  const runStatus = RUN_STATUS[flow.status];
  const orderedEvents = [...flow.events].reverse();
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-line bg-app px-2.5 py-2">
        <div className="flex items-start gap-2">
          <GitBranch size={13} className="mt-0.5 flex-none text-ink-soft" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">
                {flow.title}
              </p>
              <span
                className={cn(
                  'flex-none rounded-full border px-1.5 py-px text-[12px]',
                  runStatus.cls,
                )}
              >
                {runStatus.label}
              </span>
            </div>
            <p className="mt-0.5 text-[12px] text-ink-faint">
              {flow.flowTitle} · {flow.stages.length} 个阶段 · 开始于 {formatTime(flow.createdAt)} ·
              更新于 {formatTime(flow.updatedAt)}
            </p>
          </div>
        </div>
      </div>

      <section>
        <h3 className="mb-1.5 text-[13px] font-semibold text-ink-soft">阶段产出与确认</h3>
        <ul className="space-y-1.5">
          {flow.stages.map((stage, index) => {
            const status = STAGE_STATUS[stage.status];
            const isCurrent = flow.status === 'active' && index === flow.currentStage;
            return (
              <li
                key={stage.id}
                className={cn(
                  'rounded-xl border bg-app px-2.5 py-2',
                  isCurrent ? 'border-brand/35' : 'border-line',
                )}
              >
                <div className="flex items-start gap-2">
                  <span className="mt-[3px] flex-none">
                    <StageIcon status={stage.status} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13px] font-semibold text-ink">
                        {index + 1}. {stage.title}
                      </span>
                      <span
                        className={cn(
                          'rounded-full border px-1.5 py-px text-[12px]',
                          stage.status === 'pending'
                            ? 'border-line bg-surface text-ink-faint'
                            : status.cls,
                        )}
                      >
                        {status.label}
                      </span>
                      {stage.round > 1 && (
                        <span className="text-[12px] text-ink-faint">第 {stage.round} 次提交</span>
                      )}
                    </div>
                    {stage.summary && (
                      <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-soft">
                        {stage.summary}
                      </p>
                    )}
                    {stage.highlights && stage.highlights.length > 0 && (
                      <ul className="mt-1 space-y-0.5">
                        {stage.highlights.map((point) => (
                          <li key={point} className="flex items-start gap-1.5">
                            <span
                              aria-hidden="true"
                              className="mt-[5px] size-1 flex-none rounded-full bg-brand"
                            />
                            <span className="min-w-0 flex-1 whitespace-pre-line break-words text-[12px] leading-relaxed text-ink-soft">
                              {point}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {stage.feedback && (
                      <p className="mt-1 whitespace-pre-wrap break-words rounded-lg border border-warning/25 bg-warning/[0.07] px-2 py-1 text-[12px] leading-relaxed text-ink">
                        用户意见：{stage.feedback}
                      </p>
                    )}
                    {stage.decidedAt && (
                      <p className="mt-1 text-[12px] tabular-nums text-ink-faint">
                        确认于 {formatTime(stage.decidedAt)}
                      </p>
                    )}
                  </div>
                  {stage.output && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 flex-none px-1.5 text-[12px]"
                      aria-expanded={expanded === stage.id}
                      aria-label={`${expanded === stage.id ? '收起' : '查看'}「${stage.title}」的产出`}
                      onClick={() => onToggleStage(expanded === stage.id ? null : stage.id)}
                    >
                      {expanded === stage.id ? '收起产出' : '看产出'}
                    </Button>
                  )}
                </div>
                {expanded === stage.id && stage.output && (
                  <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-line bg-surface p-2.5">
                    <MarkdownOutput text={stage.output} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <h3 className="mb-1.5 text-[13px] font-semibold text-ink-soft">事件时间线（最新在前）</h3>
        <ol className="ml-1 border-l border-line pl-3">
          {orderedEvents.map((event) => (
            <li key={event.id} className="relative pb-2.5 last:pb-0">
              <span
                aria-hidden="true"
                className={cn(
                  'absolute -left-[17px] top-1 size-2 rounded-full border-2 border-surface',
                  EVENT_DOT[event.type],
                )}
              />
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-medium text-ink">
                  {FLOW_EVENT_LABEL[event.type]}
                </span>
                <time className="flex-none text-[12px] tabular-nums text-ink-faint">
                  {formatTime(event.at)}
                </time>
              </div>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ink-soft">
                {event.text}
              </p>
            </li>
          ))}
        </ol>
      </section>

      {flow.status !== 'active' && (
        <div className="flex justify-end border-t border-line pt-2">
          {confirmDelete ? (
            <div className="flex items-center gap-1.5">
              <span className="text-[12px] text-danger">删除后不能恢复</span>
              <Button type="button" variant="destructive" size="sm" onClick={onConfirmDelete}>
                确认删除
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onCancelDelete}>
                取消
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-[13px] text-ink-faint hover:bg-danger/10 hover:text-danger"
              onClick={onAskDelete}
            >
              <Trash2 size={11} />
              删除这条记录
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 「流程记录」面板：贴在底部，列出本机全部流程记录，点开任意一条回看每一步产出、
 * 用户的确认与意见、事件时间线。「可回访」靠的就是它——记录不随会话列表折叠。
 */
export function FlowSheet({
  open,
  currentFlow,
  flows,
  flowsLoading,
  detail,
  detailLoading,
  error,
  onClose,
  onRefresh,
  onOpenRun,
  onDeleteRun,
}: FlowSheetProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // 每次打开面板：默认选中当前会话的流程，没有就选最近一条，并刷新列表。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在打开 / 关闭时挑一次默认记录并刷新
  useEffect(() => {
    if (!open) return;
    const first = currentFlow?.id ?? flows[0]?.id ?? null;
    setSelectedId(first);
    setExpanded(null);
    setConfirmDelete(false);
    onRefresh();
    if (first) onOpenRun(first);
  }, [open]);

  // 列表刷新后发现选中的记录已经不在了（被删）：自动落到最新一条。
  useEffect(() => {
    if (!open || flowsLoading || !selectedId) return;
    if (flows.some((flow) => flow.id === selectedId)) return;
    const first = flows[0]?.id ?? null;
    setSelectedId(first);
    setExpanded(null);
    setConfirmDelete(false);
    if (first) onOpenRun(first);
  }, [open, flows, flowsLoading, selectedId, onOpenRun]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const visibleDetail = detail && detail.id === selectedId ? detail : null;
  const selectedSummary = flows.find((flow) => flow.id === selectedId) ?? null;

  function select(id: string) {
    setSelectedId(id);
    setExpanded(null);
    setConfirmDelete(false);
    onOpenRun(id);
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 点击遮罩关闭只是鼠标增强，键盘路径是 Escape 和关闭按钮
    <div
      className="fixed inset-0 z-40 flex flex-col justify-end bg-scrim backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="流程记录"
        className="max-h-[86%] overflow-y-auto rounded-t-[22px] border-t border-line bg-surface px-4 pb-[18px] pt-[9px] shadow-[0_-12px_40px_rgb(var(--ph-shadow-ink-rgb)_/_14%)]"
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-line-strong/70" />

        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-serif text-[18px] font-semibold tracking-tight text-ink">
              流程记录
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">
              每一步的产出、你的确认与意见、发生的每一件事都记在本机；随时可以回来看。
            </p>
          </div>
          <div className="flex flex-none items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onRefresh}
              disabled={flowsLoading}
              aria-label="刷新流程记录"
            >
              <RefreshCw size={13} className={flowsLoading ? 'animate-spin' : undefined} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="关闭流程记录"
            >
              <X size={15} />
            </Button>
          </div>
        </div>

        {error && <p className="mb-3 text-[13px] leading-relaxed text-danger">{error}</p>}

        <section className="mb-3">
          <h3 className="mb-1.5 text-[13px] font-semibold text-ink-soft">
            全部记录{flows.length > 0 ? `（${flows.length}）` : ''}
          </h3>
          {flowsLoading && flows.length === 0 ? (
            <p className="rounded-xl bg-app px-3 py-6 text-center text-[13px] text-ink-faint">
              正在读取流程记录…
            </p>
          ) : flows.length === 0 ? (
            <p className="rounded-xl bg-app px-3 py-6 text-center text-[13px] leading-relaxed text-ink-faint">
              还没有流程记录。使用绑定流程的技能时，每一步都会记在这里。
            </p>
          ) : (
            <ul className="space-y-1.5">
              {flows.map((flow) => {
                const status = RUN_STATUS[flow.status];
                const selected = flow.id === selectedId;
                return (
                  <li key={flow.id}>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => select(flow.id)}
                      aria-current={selected ? 'true' : undefined}
                      className={cn(
                        'h-auto w-full flex-col items-stretch gap-1 rounded-xl border px-2.5 py-2 text-left',
                        selected
                          ? 'border-brand/45 bg-brand/[0.05] hover:bg-brand/[0.07]'
                          : 'border-line bg-app hover:border-line-strong hover:bg-app',
                      )}
                    >
                      <span className="flex w-full min-w-0 items-center gap-1.5">
                        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">
                          {flow.title}
                        </span>
                        <span
                          className={cn(
                            'flex-none rounded-full border px-1.5 py-px text-[12px] font-medium',
                            status.cls,
                          )}
                        >
                          {status.label}
                        </span>
                      </span>
                      <span className="flex w-full min-w-0 items-center gap-1 text-[12px] font-normal text-ink-faint">
                        <span className="flex-none">{flow.flowTitle}</span>
                        <span className="min-w-0 flex-1 truncate">
                          · 第 {Math.min(flow.currentStage + 1, flow.stageCount)}/{flow.stageCount}{' '}
                          步「{flow.currentStageTitle}」
                        </span>
                        <span className="flex-none tabular-nums">{formatTime(flow.updatedAt)}</span>
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {selectedId && (
          <section>
            <h3 className="mb-1.5 text-[13px] font-semibold text-ink-soft">这条流程的明细</h3>
            {visibleDetail ? (
              <FlowDetail
                flow={visibleDetail}
                expanded={expanded}
                confirmDelete={confirmDelete}
                onToggleStage={setExpanded}
                onAskDelete={() => setConfirmDelete(true)}
                onConfirmDelete={() => {
                  setConfirmDelete(false);
                  onDeleteRun(visibleDetail.id);
                }}
                onCancelDelete={() => setConfirmDelete(false)}
              />
            ) : detailLoading ? (
              <p className="rounded-xl bg-app px-3 py-6 text-center text-[13px] text-ink-faint">
                正在读取明细…
              </p>
            ) : (
              <p className="rounded-xl bg-app px-3 py-6 text-center text-[13px] leading-relaxed text-ink-faint">
                {selectedSummary ? '正在读取这条记录的明细…' : '这条记录已经不在了，可能刚被删除。'}
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
