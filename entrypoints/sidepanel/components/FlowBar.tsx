import { ChevronRight, GitBranch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { FlowRun, FlowStageStatus } from '@/lib/flow/types';
import { cn } from '@/lib/utils';

interface FlowBarProps {
  flow: FlowRun;
  onOpen: () => void;
}

function segmentClass(status: FlowStageStatus): string {
  if (status === 'approved') return 'bg-brand';
  if (status === 'waiting') return 'bg-warning';
  if (status === 'active') return 'bg-brand/45';
  return 'bg-line';
}

function statusText(flow: FlowRun): string {
  const current = flow.stages[flow.currentStage];
  if (flow.status === 'done') return `已完成 ${flow.stages.length}/${flow.stages.length}`;
  if (flow.status === 'cancelled') return `已终止于「${current?.title ?? ''}」`;
  const waiting = current?.status === 'waiting' ? ' · 待你确认' : '';
  return `${flow.currentStage + 1}/${flow.stages.length} ${current?.title ?? ''}${waiting}`;
}

/**
 * 强制流程的状态栏：贴在输入框上方、和任务清单同宽。
 * 折叠时只占一行（标题 + 阶段进度 + 当前阶段）；点开进「流程记录」看每一步的产出与确认。
 */
export function FlowBar({ flow, onOpen }: FlowBarProps) {
  const active = flow.status === 'active';
  return (
    <div className="px-3.5 pb-1.5">
      <div className="overflow-hidden rounded-xl border border-line bg-surface-soft/60">
        <Button
          type="button"
          variant="ghost"
          onClick={onOpen}
          aria-label={`流程「${flow.title}」${statusText(flow)}，点击查看流程记录`}
          className="h-auto w-full items-center gap-1.5 rounded-none px-2.5 py-1.5"
        >
          <GitBranch
            size={11}
            className={cn(
              'flex-none',
              active ? 'text-brand' : flow.status === 'done' ? 'text-success' : 'text-ink-faint',
            )}
          />
          <span className="flex-none text-[10px] font-semibold text-ink-soft">流程</span>
          <span className="min-w-0 flex-1 truncate text-left text-[9.5px] font-normal text-ink-faint">
            {flow.title} · {statusText(flow)}
          </span>
          <span aria-hidden="true" className="flex w-9 flex-none items-center gap-[2px]">
            {flow.stages.map((stage) => (
              <span
                key={stage.id}
                className={cn('h-[3px] flex-1 rounded-full', segmentClass(stage.status))}
              />
            ))}
          </span>
          <ChevronRight size={12} className="flex-none text-ink-faint" />
        </Button>
      </div>
    </div>
  );
}
