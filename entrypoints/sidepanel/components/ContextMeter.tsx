import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatTokenCount } from '@/lib/agent/run-stop';
import type { ContextSegmentKind, ContextSnapshot } from '@/lib/context/types';
import { cn } from '@/lib/utils';

/**
 * 进度条本身只有一种颜色（用掉多少就多长），这些颜色只在悬停图例时标出「这一段」，
 * 所以必须和底色（brand 橙）拉得开；任何接近橙红的色都留不得，否则等于没标。
 */
const SEGMENT_COLORS: Record<ContextSegmentKind, string> = {
  system: 'var(--ph-seg-system)',
  user: 'var(--ph-seg-user)',
  assistant: 'var(--ph-seg-assistant)',
  thinking: 'var(--ph-seg-thinking)',
  tools: 'var(--ph-seg-tools)',
  tool: 'var(--ph-seg-tool)',
  summary: 'var(--ph-seg-summary)',
  image: 'var(--ph-seg-image)',
};

const STATE_TEXT: Record<ContextSnapshot['state'], string> = {
  ok: '展示这一轮发给模型的上下文。70% 自动压缩，95% 强制收尾。',
  near: '上下文接近软阈值，下一步会自动压缩早期内容。',
  compacting: '正在把早期内容压成工作记忆，保留最近 4 轮。',
  compacted: '已压缩早期内容；原文仍保存在本机，可回读。',
  degraded: '压缩失败，已改用规则摘要；原文未删除。',
  exhausted: '上下文无法继续压缩，本轮可能随时停止。',
};

function actionText(context: ContextSnapshot, busy: boolean): string {
  if (context.state === 'compacting') return '正在压缩…';
  if (busy) return '任务运行中';
  if (context.ratio < 0.3) return '还不需要压缩';
  return '压缩上下文';
}

export function ContextMeter({
  context,
  busy,
  onCompact,
}: {
  context: ContextSnapshot | null;
  busy: boolean;
  onCompact: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<ContextSegmentKind | null>(null);
  // 卡片在按钮上方，中间有段空隙；直接离开按钮就关会导致“移进卡片前就消失”。
  // 用一小段延迟关闭 + 移入卡片时取消，让指针穿过空隙时卡片不闪关。
  const closeTimer = useRef<number | null>(null);
  const cancelClose = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const enter = () => {
    cancelClose();
    setOpen(true);
  };
  const leave = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), 180);
  };
  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  if (!context) return null;
  const level = context.ratio >= 0.9 ? 'high' : context.ratio >= 0.7 ? 'near' : 'ok';
  const disabled = busy || context.state === 'compacting' || context.ratio < 0.3;
  const usedPercent = Math.min(100, context.ratio * 100);
  // 进度条只有一种颜色：用掉多少就是多长。悬停某一段时才把那一小截单独染色，
  // 其余部分保持底色，所以「总占用」和「这块钱花在哪」不会互相打架。
  const fillClass = level === 'high' ? 'bg-danger' : 'bg-brand';
  const spotlight = (() => {
    if (!active) return null;
    let offset = 0;
    for (const segment of context.segments) {
      if (segment.kind === active) {
        return {
          color: SEGMENT_COLORS[segment.kind],
          left: offset * usedPercent,
          width: Math.max(1, segment.ratio * usedPercent),
        };
      }
      offset += segment.ratio;
    }
    return null;
  })();

  return (
    <fieldset
      aria-label="上下文占用"
      className="relative m-0 flex min-w-0 flex-none items-center border-0 p-0"
      onMouseEnter={enter}
      onMouseLeave={leave}
      onFocus={enter}
      onBlur={leave}
    >
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`上下文占用 ${Math.round(context.ratio * 100)}%`}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'inline-flex h-6 items-center gap-1.5 rounded-[7px] px-1 transition hover:bg-ink/[0.045]',
          level === 'high' && 'text-danger',
        )}
      >
        <span
          className={cn(
            'flex h-[5px] w-[48px] overflow-hidden rounded-full bg-ink/10',
            level === 'high' && 'bg-danger/15',
          )}
          aria-hidden="true"
        >
          <i
            className={cn('h-full rounded-full transition-[width]', fillClass)}
            style={{ width: `${Math.max(2, usedPercent)}%` }}
          />
        </span>
        <span className="font-mono text-[13px] font-semibold tabular-nums text-ink-faint">
          {Math.round(context.ratio * 100)}
          <span className="text-[12px]">%</span>
        </span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="上下文窗口"
          onMouseEnter={enter}
          onMouseLeave={leave}
          className="absolute bottom-[28px] right-0 z-20 w-[286px] rounded-2xl border border-line bg-surface p-3.5 shadow-[0_22px_46px_rgb(var(--ph-shadow-rgb)_/_16%),0_1px_0_var(--ph-highlight)_inset]"
        >
          <div className="flex items-baseline justify-between gap-2">
            <b className="font-serif text-[15px] font-semibold text-ink">上下文窗口</b>
            <span
              className={cn(
                'font-mono text-[13px] font-semibold text-ink-soft',
                level === 'high' && 'text-danger',
              )}
            >
              {Math.round(context.ratio * 100)}%
            </span>
          </div>
          <p className="m-0 mt-1 text-[12px] leading-relaxed text-ink-soft">
            {STATE_TEXT[context.state]}
          </p>

          <div className="relative mt-2.5">
            <div className="relative h-[7px] overflow-hidden rounded-full bg-ink/[0.08]">
              <div
                className={cn('h-full rounded-full transition-[width]', fillClass)}
                style={{ width: `${Math.max(1, usedPercent)}%` }}
              />
              {spotlight && (
                <i
                  className="absolute inset-y-0 rounded-[2px] ring-1 ring-surface/70"
                  style={{
                    left: `${spotlight.left}%`,
                    width: `${spotlight.width}%`,
                    backgroundColor: spotlight.color,
                  }}
                />
              )}
            </div>
            <span
              className="absolute bottom-[-2px] left-0 h-[11px] w-px bg-ink/25"
              style={{ left: `${context.thresholds.compact * 100}%` }}
            />
            <span
              className="absolute bottom-[-2px] h-[11px] w-px bg-danger/50"
              style={{ left: `${context.thresholds.stop * 100}%` }}
            />
          </div>

          <div className="mt-2 flex items-baseline justify-between text-[12px] text-ink-faint">
            <span>
              已用{' '}
              <b className="font-mono text-[12px] text-ink-soft">
                {formatTokenCount(context.used)}
              </b>{' '}
              tokens{context.source === 'estimate' ? '（估算）' : ''}
            </span>
            <span>窗口 {formatTokenCount(context.window)}</span>
          </div>

          <div className="mt-2.5 space-y-0.5">
            {context.segments.map((segment) => (
              <button
                key={segment.kind}
                type="button"
                onMouseEnter={() => setActive(segment.kind)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(segment.kind)}
                onBlur={() => setActive(null)}
                className={cn(
                  'flex w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-left transition hover:bg-ink/[0.035]',
                  active === segment.kind && 'bg-ink/[0.035]',
                )}
              >
                <i
                  className="size-1.5 flex-none rounded-full"
                  style={{ backgroundColor: SEGMENT_COLORS[segment.kind] }}
                />
                <span className="w-[52px] flex-none text-[12px] text-ink-soft">
                  {segment.label}
                </span>
                <span className="w-[32px] flex-none text-right font-mono text-[12px] font-semibold text-ink">
                  {Math.round(segment.ratio * 100)}%
                </span>
                <span className="w-[44px] flex-none text-right font-mono text-[12px] text-ink-faint">
                  {formatTokenCount(segment.tokens)}
                </span>
                <span className="min-w-0 flex-1 truncate text-right text-[12px] text-ink-faint">
                  {segment.note ?? (segment.items !== undefined ? `${segment.items} 项` : '')}
                </span>
              </button>
            ))}
          </div>

          <p className="m-0 mt-1.5 text-[12px] leading-relaxed text-ink-faint">
            进度条只表示用了多少；把指针移到下面某一行，会标出它占的那一截。
          </p>

          {context.checkpoint ? (
            <p className="m-0 mt-2 text-[12px] text-ink-faint">
              已压缩 {context.checkpoint.count} 条 · 释放{' '}
              {formatTokenCount(Math.max(0, context.checkpoint.before - context.checkpoint.after))}{' '}
              token
              {context.checkpoint.degraded ? ' · 规则摘要' : ''}
            </p>
          ) : null}

          <button
            type="button"
            onClick={onCompact}
            disabled={disabled}
            className={cn(
              'mt-2.5 flex h-8 w-full items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface-soft text-[13px] font-semibold text-ink-soft transition',
              disabled
                ? 'cursor-default opacity-55'
                : 'hover:border-brand/20 hover:bg-brand/[0.08] hover:text-brand-strong',
            )}
          >
            {context.state === 'compacting' ? <Loader2 size={11} className="animate-spin" /> : null}
            {actionText(context, busy)}
          </button>
          <p className="m-0 mt-1.5 text-center text-[12px] text-ink-faint">
            压缩后保留最近 4 轮和当前页地址/标题
          </p>
        </div>
      ) : null}
    </fieldset>
  );
}
