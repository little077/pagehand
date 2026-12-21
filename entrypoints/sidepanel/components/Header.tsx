import { Activity, Files, History, RotateCcw, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TopTip } from '@/components/ui/top-tip';
import { cn } from '@/lib/utils';

interface HeaderProps {
  connection: 'connecting' | 'ready' | 'lost';
  hasThread: boolean;
  busy?: boolean;
  title?: string;
  /** 当前会话的产物数量；为 0 时入口不显示角标。 */
  fileCount?: number;
  /** 首页内容滑到顶栏下方时，顶栏换成可读的纸色背景。 */
  scrolled?: boolean;
  onNewThread: () => void;
  onOpenTrace: () => void;
  showTrace?: boolean;
  onOpenSessions: () => void;
  onOpenFiles: () => void;
  onOpenSettings: () => void;
}

const CONNECTION_LABEL: Record<HeaderProps['connection'], string> = {
  connecting: '连接中',
  ready: '已连接',
  lost: '已断开',
};

const CONNECTION_COLOR: Record<HeaderProps['connection'], string> = {
  connecting: 'bg-warning',
  ready: 'bg-success',
  lost: 'bg-danger',
};

function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path d="M6 3.5h7l4 4v13H6z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M13 3.5v4h4" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="m9 12 1.1 4.4 1.2-1.6 1.9.8-1.2-1.8 1.8-.8L9 12Z" fill="currentColor" />
    </svg>
  );
}

function FilesButton({
  count,
  onClick,
  className,
}: {
  count: number;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      onClick={onClick}
      aria-label={`会话文件${count > 0 ? `，${count} 个` : ''}`}
      className={cn('group relative', className)}
    >
      <Files size={14} strokeWidth={1.7} />
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 min-w-[12px] rounded-full bg-brand px-1 text-center text-[12px] font-semibold leading-3 text-white">
          {count > 99 ? '99+' : count}
        </span>
      )}
      <TopTip label="会话文件" desc="抓取和写下的产物，可预览下载" />
    </Button>
  );
}

export function Header({
  connection,
  hasThread,
  busy = false,
  title = '新任务',
  fileCount = 0,
  scrolled = false,
  onNewThread,
  onOpenTrace,
  showTrace = false,
  onOpenSessions,
  onOpenFiles,
  onOpenSettings,
}: HeaderProps) {
  const statusText = busy ? '运行中' : CONNECTION_LABEL[connection];
  const statusColor = busy ? 'bg-brand' : CONNECTION_COLOR[connection];
  const statusPulse = busy || connection === 'connecting';

  if (!hasThread) {
    const iconClass = scrolled
      ? 'text-ink-soft hover:bg-ink/[0.055] hover:text-ink'
      : 'text-white/70 hover:bg-white/10 hover:text-white';

    return (
      <header
        className={cn(
          'absolute inset-x-0 top-0 z-30 flex h-[54px] items-center justify-between border-b px-4 transition-[background-color,border-color,color] duration-200',
          scrolled
            ? 'border-line bg-app/95 text-ink backdrop-blur'
            : 'border-transparent text-white',
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={cn(
              'text-[12px] font-semibold tracking-[0.26em] transition-colors',
              scrolled ? 'text-ink' : 'text-white/90',
            )}
          >
            PAGEHAND
          </span>
          <span
            className={cn(
              'inline-flex items-center gap-1 text-[12px] tracking-[0.04em] transition-colors',
              scrolled ? 'text-ink-faint' : 'text-white/65',
            )}
          >
            <i
              className={cn(
                'size-1 rounded-full ring-2',
                scrolled ? 'ring-ink/10' : 'ring-white/10',
                CONNECTION_COLOR[connection],
                connection === 'connecting' && 'animate-pulse',
              )}
            />
            {CONNECTION_LABEL[connection]}
          </span>
        </div>

        <div className="flex items-center gap-0.5">
          <FilesButton count={fileCount} onClick={onOpenFiles} className={iconClass} />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onOpenSessions}
            aria-label="历史会话"
            className={cn('group relative', iconClass)}
          >
            <History size={14} strokeWidth={1.7} />
            <TopTip label="历史会话" desc="存在这台电脑，接着上次的活" />
          </Button>
          {showTrace && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onOpenTrace}
              aria-label="运行记录"
              className={cn('group relative', iconClass)}
            >
              <Activity size={14} strokeWidth={1.8} />
              <TopTip label="运行记录" desc="每一步调了什么，可导出" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onOpenSettings}
            aria-label="模型设置"
            className={cn('group relative', iconClass)}
          >
            <Settings2 size={14} strokeWidth={1.7} />
            <TopTip label="模型设置" desc="模型、授权与隐私边界" />
          </Button>
        </div>
      </header>
    );
  }

  return (
    <header className="ph-task-in relative z-30 flex h-14 flex-shrink-0 items-center gap-2.5 border-b border-line bg-app/95 px-3 backdrop-blur">
      <span className="flex size-7 flex-shrink-0 items-center justify-center rounded-lg bg-brand text-white shadow-[0_3px_9px_rgb(var(--ph-brand-rgb)_/_24%)]">
        <BrandMark />
      </span>

      <div className="min-w-0 flex-1">
        <b className="block truncate text-[14px] font-semibold leading-tight text-ink">{title}</b>
        <div className="mt-1 flex items-center gap-1 text-[12px] leading-none text-ink-faint">
          <i className={cn('size-1 rounded-full', statusColor, statusPulse && 'animate-pulse')} />
          <span className="truncate">{statusText}</span>
        </div>
      </div>

      <div className="flex flex-shrink-0 items-center gap-0.5">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onNewThread}
          aria-label="开始新会话"
          className="group relative"
        >
          <RotateCcw size={14} strokeWidth={1.8} />
          <TopTip label="新会话" desc="结束这一轮，重新开始" />
        </Button>
        <FilesButton count={fileCount} onClick={onOpenFiles} />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onOpenSessions}
          aria-label="历史会话"
          className="group relative"
        >
          <History size={14} strokeWidth={1.7} />
          <TopTip label="历史会话" desc="存在这台电脑，接着上次的活" />
        </Button>
        {showTrace && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onOpenTrace}
            aria-label="运行记录"
            className="group relative"
          >
            <Activity size={14} strokeWidth={1.8} />
            <TopTip label="运行记录" desc="每一步调了什么，可导出" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onOpenSettings}
          aria-label="模型设置"
          className="group relative"
        >
          <Settings2 size={14} strokeWidth={1.7} />
          <TopTip label="模型设置" desc="模型、授权与隐私边界" />
        </Button>
      </div>
    </header>
  );
}
