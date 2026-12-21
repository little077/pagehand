import { Check, ChevronDown, Circle, ListChecks, Loader2, Pause } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { TaskItem } from '@/lib/ipc/protocol';
import { cn } from '@/lib/utils';

interface TaskBoardProps {
  tasks: TaskItem[];
  /** 这一轮是否真的在跑；停下或等用户回答时，进行中的项不再转圈。 */
  running?: boolean;
}

function StatusIcon({ status, running }: { status: TaskItem['status']; running: boolean }) {
  if (status === 'completed') return <Check size={11} className="text-success" />;
  if (status === 'in_progress') {
    return running ? (
      <Loader2 size={11} className="animate-spin text-brand" />
    ) : (
      <Pause size={11} className="text-ink-faint" />
    );
  }
  return <Circle size={11} className="text-ink-faint" />;
}

/**
 * 会话级任务清单：折叠时只占一行（进度 + 当前项），点开看全部。
 * 它跟着会话走，不在某一条回答里，所以放在输入框上方而不是消息流里。
 */
export function TaskBoard({ tasks, running = false }: TaskBoardProps) {
  const [open, setOpen] = useState(false);
  if (tasks.length === 0) return null;

  const done = tasks.filter((task) => task.status === 'completed').length;
  const total = tasks.length;
  const allDone = done === total;
  const current = tasks.find((task) => task.status === 'in_progress');

  return (
    <div className="px-3.5 pb-1.5">
      <div className="overflow-hidden rounded-xl border border-line bg-surface-soft/60">
        <Button
          type="button"
          variant="ghost"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-label={`任务清单，已完成 ${done} 项，共 ${total} 项`}
          className="h-auto w-full items-center gap-1.5 rounded-none px-2.5 py-1.5"
        >
          <ListChecks
            size={11}
            className={cn('flex-none', allDone ? 'text-success' : 'text-brand')}
          />
          <span
            className={cn(
              'flex-none text-[13px] font-semibold',
              allDone ? 'text-success' : 'text-ink-soft',
            )}
          >
            任务 {done}/{total}
          </span>
          <span className="min-w-0 flex-1 truncate text-left text-[12px] font-normal text-ink-faint">
            {current ? current.text : allDone ? '已全部完成' : '待开始'}
          </span>
          <ChevronDown
            size={12}
            className={cn('flex-none text-ink-faint transition-transform', open && 'rotate-180')}
          />
        </Button>
        {open ? (
          <ul className="space-y-1 border-t border-line px-2.5 py-2">
            {tasks.map((task) => (
              <li key={task.text} className="flex items-start gap-1.5">
                <span className="mt-[2px] flex-none">
                  <StatusIcon status={task.status} running={running} />
                </span>
                <span
                  className={cn(
                    'min-w-0 text-[13px] leading-[1.55]',
                    task.status === 'completed' ? 'text-ink-faint line-through' : 'text-ink-soft',
                  )}
                >
                  {task.text}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
