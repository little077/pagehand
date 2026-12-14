import { AlertTriangle, Ban, CheckCircle2, ChevronDown, ExternalLink, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatTokenCount } from '@/lib/agent/run-stop';
import { cn } from '@/lib/utils';
import { parseVfsUri } from '@/lib/vfs/paths';
import { openVfsPage } from '../lib/open-vfs';
import type { ToolItem } from '../lib/runs';
import { describeRun, formatDuration, formatElapsed, type RunView, toolLabel } from '../lib/runs';

function pretty(value: unknown): string {
  if (value === undefined) return '无';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function RunMeter({
  run,
  progress,
  contextRatio,
  now,
}: {
  run: RunView;
  progress?: { calls: number; tokens: number; limit?: number | null } | null;
  contextRatio?: number | null;
  now: number;
}) {
  const elapsedMs = run.startedAt === null ? 0 : Math.max(0, now - run.startedAt);
  // 没有单轮预算之后，「本轮上下文占用」是唯一有明确上限、且随干活单调增长的量，
  // 所以进度就按它推进；和底部上下文指示器共用同一个 ratio，两处百分比不会打架。
  const ratio = Math.min(1, Math.max(0, contextRatio ?? 0));
  const percent = Math.round(ratio * 100);
  const level = ratio >= 0.9 ? 'danger' : ratio >= 0.7 ? 'warning' : 'brand';
  return (
    <div className="pb-1 pl-[20px] pr-1">
      <div
        className="relative h-1 overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-label="本轮上下文占用"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-300 ease-out',
            level === 'danger' ? 'bg-danger' : level === 'warning' ? 'bg-warning' : 'bg-brand',
          )}
          style={{ width: `${Math.max(2, percent)}%` }}
        />
      </div>
      <div className="mt-1 flex items-center gap-1 text-[8.5px] tabular-nums text-ink-faint">
        <span>{run.stepCount} 步</span>
        {progress?.limit ? (
          <span>
            · 请求 {progress.calls}/{progress.limit}
          </span>
        ) : null}
        {progress && progress.tokens > 0 ? (
          <span>· {formatTokenCount(progress.tokens)} token</span>
        ) : null}
        <span>· {formatElapsed(elapsedMs)}</span>
        <span
          className={cn(
            'ml-auto',
            level === 'danger' && 'text-danger',
            level === 'warning' && 'text-warning',
          )}
        >
          窗口 {percent}%
        </span>
      </div>
    </div>
  );
}

function StatusMark({ run }: { run: RunView }) {
  if (run.status === 'running') {
    return <Loader2 size={13} className="flex-shrink-0 animate-spin text-brand" />;
  }
  if (
    run.stopReason === 'stuck' ||
    run.stopReason === 'llm_timeout' ||
    run.stopReason === 'iteration_limit'
  ) {
    return <AlertTriangle size={13} className="flex-shrink-0 text-warning" />;
  }
  if (run.status === 'error') {
    return <AlertTriangle size={13} className="flex-shrink-0 text-danger" />;
  }
  if (run.status === 'stopped') {
    return <Ban size={13} className="flex-shrink-0 text-ink-faint" />;
  }
  return <CheckCircle2 size={13} className="flex-shrink-0 text-success" />;
}

function StepRow({
  tool,
  step,
  now,
  expanded,
  onToggle,
}: {
  tool: ToolItem;
  step: number;
  now: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const running = tool.status === 'running';
  const failed = tool.status === 'error';
  const duration = tool.durationMs ?? (running ? Math.max(0, now - tool.startedAt) : 0);
  const detailId = `step-detail-${tool.id}`;
  const artifact = (tool.details as { artifact?: { chars?: number } } | undefined)?.artifact;
  const summary = artifact ? `${tool.summary} · 原文已外置` : tool.summary;
  // write_file 的 details 带 vfs:// 句柄，能直接定位到文件页，不用再从会话 id 猜。
  const written =
    tool.status === 'ok'
      ? parseVfsUri((tool.details as { uri?: string } | undefined)?.uri ?? '')
      : null;

  return (
    <li className="relative pb-1 pl-[26px] last:pb-0 before:absolute before:bottom-0 before:left-[8px] before:top-0 before:w-px before:bg-line before:content-[''] last:before:bottom-[calc(50%-1px)]">
      <span
        aria-hidden="true"
        className={cn(
          'absolute left-[3px] top-1/2 z-[1] -mt-[5.5px] size-[11px] rounded-full border-[1.5px] ring-[3px] ring-app',
          running
            ? 'animate-spin border-brand/25 border-t-brand bg-app'
            : failed
              ? 'border-danger bg-danger'
              : 'border-brand bg-brand',
        )}
      />

      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onToggle}
        className="group h-auto w-full justify-start gap-1.5 rounded-md px-0 py-1 text-left hover:bg-transparent"
        aria-expanded={expanded}
        aria-controls={detailId}
        aria-label={`第 ${step} 步详情：${toolLabel(tool.name)}`}
      >
        <span className="min-w-0 flex-1">
          <b className="block truncate text-[10.5px] font-semibold text-ink transition group-hover:text-brand-strong">
            {toolLabel(tool.name)}
          </b>
          <span className="block truncate text-[9.5px] leading-relaxed text-ink-soft">
            {summary}
          </span>
        </span>
        <span className="flex flex-shrink-0 items-center gap-1 text-[9px] tabular-nums text-ink-faint">
          {running && <Loader2 size={10} className="animate-spin" />}
          {tool.status === 'ok' && <CheckCircle2 size={10} className="text-success" />}
          {failed && <AlertTriangle size={10} className="text-danger" />}
          {formatDuration(duration)}
        </span>
        <ChevronDown
          size={11}
          className={cn(
            'flex-shrink-0 text-ink-faint transition-transform',
            expanded && 'rotate-180',
          )}
        />
      </Button>

      {expanded && (
        <div
          id={detailId}
          className="mb-1.5 mt-1 space-y-2 rounded-[9px] border border-line bg-surface px-2.5 py-2"
        >
          {written && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 w-full justify-start gap-1.5 rounded-md px-2 text-[10px] font-normal"
              aria-label={`在文件页打开 ${written.path}`}
              onClick={() => openVfsPage(written.sessionId, written.path)}
            >
              <ExternalLink size={11} className="flex-shrink-0" />
              <span className="truncate">在文件页打开 {written.path}</span>
            </Button>
          )}
          <div>
            <div className="mb-1 text-[8px] font-bold uppercase tracking-[0.08em] text-ink-faint">
              参数
            </div>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-app p-1.5 font-mono text-[8.5px] leading-relaxed text-ink-soft">
              {pretty(tool.args)}
            </pre>
          </div>
          <div>
            <div className="mb-1 text-[8px] font-bold uppercase tracking-[0.08em] text-ink-faint">
              结果
            </div>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md bg-app p-1.5 font-mono text-[8.5px] leading-relaxed text-ink-soft">
              {pretty(tool.details)}
            </pre>
            {tool.images?.map((image) => (
              <img
                key={`${tool.id}-${image.mimeType}-${image.data.slice(0, 16)}`}
                src={`data:${image.mimeType};base64,${image.data}`}
                alt="工具截图"
                className="mt-2 max-h-72 w-full rounded-md border border-line object-contain"
              />
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

export function AgentRun({
  run,
  progress,
  contextRatio,
}: {
  run: RunView;
  progress?: { calls: number; tokens: number; limit?: number | null } | null;
  contextRatio?: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [expandedToolId, setExpandedToolId] = useState<string | null>(null);

  useEffect(() => {
    if (run.status === 'error') setOpen(true);
  }, [run.status]);

  useEffect(() => {
    if (run.status !== 'running') return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [run.status]);

  const liveElapsedMs =
    run.startedAt === null
      ? 0
      : Math.max(0, (run.status === 'running' ? now : (run.endedAt ?? now)) - run.startedAt);
  // 结束后以运行时记录的本轮耗时为准确值；运行中才用时间戳现算。
  const elapsedMs = run.status === 'running' ? liveElapsedMs : run.elapsedMs;
  const bodyId = `run-body-${run.id}`;

  return (
    <div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          if (open) setExpandedToolId(null);
          setOpen((value) => !value);
        }}
        aria-expanded={open}
        aria-controls={bodyId}
        className="h-auto w-full justify-start gap-[7px] rounded-lg px-0.5 py-1 text-left hover:bg-ink/[0.03]"
      >
        <StatusMark run={run} />
        <span className="min-w-0 flex-1 truncate text-[10.5px] font-semibold tracking-[0.01em] text-ink-soft">
          {describeRun(run, elapsedMs)}
        </span>
        {run.status === 'running' && run.startedAt !== null && (
          <span className="flex-shrink-0 text-[9px] tabular-nums text-ink-faint">
            {formatElapsed(elapsedMs)}
          </span>
        )}
        <ChevronDown
          size={12}
          className={cn(
            'flex-shrink-0 text-ink-faint transition-transform duration-200',
            !open && '-rotate-90',
          )}
        />
      </Button>

      {run.status === 'running' && run.startedAt !== null ? (
        <RunMeter run={run} progress={progress} contextRatio={contextRatio} now={now} />
      ) : null}

      {open && (
        <div id={bodyId} className="pt-1">
          {run.notes.length > 0 && (
            <div className="mb-2 ml-[20px] space-y-1">
              {run.notes.map((note) => (
                <p
                  key={note.id}
                  className="line-clamp-4 whitespace-pre-wrap break-words text-[9.5px] leading-relaxed text-ink-faint"
                >
                  {note.text}
                </p>
              ))}
            </div>
          )}
          <ol>
            {run.tools.map((tool, index) => (
              <StepRow
                key={tool.id}
                tool={tool}
                step={index + 1}
                now={now}
                expanded={expandedToolId === tool.id}
                onToggle={() =>
                  setExpandedToolId((current) => (current === tool.id ? null : tool.id))
                }
              />
            ))}
          </ol>
          {run.tools.length === 0 && (
            <p className="pb-1 pl-[26px] text-[9.5px] text-ink-faint">正在等模型返回…</p>
          )}
        </div>
      )}
    </div>
  );
}
