import { AlertTriangle, Ban, CheckCircle2, ChevronDown, ExternalLink, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { toolActivity } from '@/lib/agent/progress';
import { formatTokenCount } from '@/lib/agent/run-stop';
import { cn } from '@/lib/utils';
import { parseVfsUri } from '@/lib/vfs/paths';
import { useI18n } from '../lib/i18n';
import { openVfsPage } from '../lib/open-vfs';
import type { ToolItem } from '../lib/runs';
import {
  describeRun,
  formatDuration,
  formatElapsed,
  type RunView,
  type ToolGroup,
} from '../lib/runs';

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
      <div className="mt-1 flex items-center gap-1 text-[12px] tabular-nums text-ink-faint">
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
        aria-label={`第 ${step} 步详情：${toolActivity(tool.name, tool.args)}`}
      >
        <span className="min-w-0 flex-1">
          <b className="block truncate text-[13px] font-semibold text-ink transition group-hover:text-brand-strong">
            {toolActivity(tool.name, tool.args)}
          </b>
          <span className="block truncate text-[12px] leading-relaxed text-ink-soft">
            {summary}
          </span>
        </span>
        <span className="flex flex-shrink-0 items-center gap-1 text-[12px] tabular-nums text-ink-faint">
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
              className="h-7 w-full justify-start gap-1.5 rounded-md px-2 text-[13px] font-normal"
              aria-label={`在文件页打开 ${written.path}`}
              onClick={() => openVfsPage(written.sessionId, written.path)}
            >
              <ExternalLink size={11} className="flex-shrink-0" />
              <span className="truncate">在文件页打开 {written.path}</span>
            </Button>
          )}
          <div>
            <div className="mb-1 text-[12px] font-bold uppercase tracking-[0.08em] text-ink-faint">
              参数
            </div>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-app p-1.5 font-mono text-[12px] leading-relaxed text-ink-soft">
              {pretty(tool.args)}
            </pre>
          </div>
          <div>
            <div className="mb-1 text-[12px] font-bold uppercase tracking-[0.08em] text-ink-faint">
              结果
            </div>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md bg-app p-1.5 font-mono text-[12px] leading-relaxed text-ink-soft">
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
  group,
  single,
  progress,
  contextRatio,
}: {
  run: RunView;
  group: ToolGroup;
  single: boolean;
  progress?: { calls: number; tokens: number; limit?: number | null } | null;
  contextRatio?: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [expandedToolId, setExpandedToolId] = useState<string | null>(null);

  const running = run.status === 'running' && group.tools.some((tool) => tool.status === 'running');
  const failed = group.tools.some((tool) => tool.status === 'error');
  const stopped =
    run.status === 'stopped' && (single || group.tools.some((tool) => tool.status === 'running'));
  const error = failed || (single && run.status === 'error');
  useEffect(() => {
    if (error && run.status === 'error') setOpen(true);
  }, [error, run.status]);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [running]);

  const bodyId = `run-body-${group.id}`;
  const endStep = group.firstStep + group.tools.length - 1;
  const t = useI18n();
  const range =
    group.tools.length === 1 ? `第 ${endStep} 步` : `第 ${group.firstStep}–${endStep} 步`;
  const activeTool = group.tools.findLast((tool) => tool.status === 'running') ?? run.currentTool;
  const title = running
    ? `${range} · 正在${activeTool ? toolActivity(activeTool.name, activeTool.args) : ''}`
    : stopped || error
      ? single
        ? describeRun(run)
        : failed
          ? `${range} · 有操作未成功`
          : `${range} · 已停止`
      : `${range} · ${t('runExecuted')}`;
  const Icon = running ? Loader2 : stopped ? Ban : error ? AlertTriangle : CheckCircle2;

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
        <Icon
          size={13}
          className={cn(
            'flex-shrink-0',
            running
              ? 'animate-spin text-brand'
              : stopped
                ? 'text-ink-faint'
                : error
                  ? 'text-warning'
                  : 'text-success',
          )}
        />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-[0.01em] text-ink-soft">
          {title}
        </span>
        <ChevronDown
          size={12}
          className={cn(
            'flex-shrink-0 text-ink-faint transition-transform duration-200',
            !open && '-rotate-90',
          )}
        />
      </Button>

      {running && run.startedAt !== null && (
        <RunMeter run={run} progress={progress} contextRatio={contextRatio} now={now} />
      )}

      {open && (
        <div id={bodyId} className="pt-1">
          <ol>
            {group.tools.map((tool, index) => (
              <StepRow
                key={tool.id}
                tool={tool}
                step={group.firstStep + index}
                now={now}
                expanded={expandedToolId === tool.id}
                onToggle={() =>
                  setExpandedToolId((current) => (current === tool.id ? null : tool.id))
                }
              />
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
