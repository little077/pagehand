import { ArrowLeftRight, Check, ChevronDown, GitBranch, X } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { InteractionCardProps } from './InteractionCard';
import { MarkdownOutput } from './MarkdownOutput';

/**
 * 流程节点确认卡片：强制流程的真人卡点。
 * 卡片先给用户「一眼能抓住」的东西：一句话摘要 + 2–5 条要点；完整产出折叠在下面，
 * 展开后按 Markdown 排版（表格、列表），不再把一大段原始 Markdown 直接糊在滚动框里。
 * 用户通过才进入下一阶段；退回在原阶段改；终止结束整条流程。备注对通过/退回都生效。
 */
export function FlowGateCard({ item, queue, onRespond, onCollapse }: InteractionCardProps) {
  const highlights = item.highlights ?? [];
  const output = item.output ?? '';
  const [note, setNote] = useState('');
  // 新流程一定有要点，默认收起完整产出；旧记录没有要点时默认展开，避免什么都不显示。
  const [showOutput, setShowOutput] = useState(highlights.length === 0);

  function submit(decision: 'approve' | 'revise' | 'cancel') {
    const feedback = note.trim();
    onRespond(item.toolCallId, {
      status: 'answered',
      values: { decision, ...(feedback ? { feedback } : {}) },
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCollapse?.();
    }
  }

  return (
    <div
      role="dialog"
      aria-label="流程节点确认"
      onKeyDown={onKeyDown}
      className="ph-rise rounded-2xl border border-brand/30 bg-surface p-3 shadow-[0_10px_28px_rgb(var(--ph-shadow-ink-rgb)_/_10%)]"
    >
      <div className="flex items-center gap-1.5">
        <GitBranch size={13} strokeWidth={1.9} className="flex-shrink-0 text-brand" />
        <span className="truncate text-[13px] font-medium text-ink-soft">
          {item.flowTitle ?? '流程'} · 第 {item.stepLabel ?? ''} 步
        </span>
        <span className="ml-auto flex flex-shrink-0 items-center gap-1.5 text-[12px] text-ink-faint">
          {queue && <span className="tabular-nums">{queue}</span>}
          {onCollapse && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onCollapse}
              aria-label="收起卡片，先回到输入框"
              className="size-5 rounded-md"
            >
              <ChevronDown size={12} />
            </Button>
          )}
        </span>
      </div>

      <p className="mt-2 text-[12.5px] font-semibold leading-relaxed text-ink">
        「{item.stageTitle ?? '当前阶段'}」这一步，等你确认
      </p>
      {item.summary && (
        <p className="mt-1 whitespace-pre-line break-words text-[13px] leading-relaxed text-ink-soft">
          {item.summary}
        </p>
      )}

      {highlights.length > 0 && (
        <ul
          aria-label="这一步的要点"
          className="mt-2 space-y-1.5 rounded-xl border border-line bg-app px-2.5 py-2"
        >
          {highlights.map((point) => (
            <li key={point} className="flex items-start gap-1.5">
              <span
                aria-hidden="true"
                className="mt-[6px] size-1.5 flex-none rounded-full bg-brand"
              />
              <span className="min-w-0 flex-1 whitespace-pre-line break-words text-[13px] leading-relaxed text-ink">
                {point}
              </span>
            </li>
          ))}
        </ul>
      )}

      {output && (
        <div className="mt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={showOutput}
            aria-controls="ph-flow-gate-output"
            onClick={() => setShowOutput((value) => !value)}
            className="h-7 w-full justify-between rounded-lg border border-line bg-surface px-2 text-[13px] font-normal text-ink-soft hover:border-line-strong hover:bg-surface"
          >
            <span>{showOutput ? '收起完整产出' : `查看完整产出（${output.length} 字）`}</span>
            <ChevronDown
              size={12}
              className={cn('flex-shrink-0 transition-transform', showOutput && 'rotate-180')}
            />
          </Button>
          {showOutput && (
            <div
              id="ph-flow-gate-output"
              className="mt-1.5 max-h-[240px] overflow-auto rounded-xl border border-line bg-app p-2.5"
            >
              <MarkdownOutput text={output} />
            </div>
          )}
        </div>
      )}

      <Input
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="修改意见或补充说明（可选），例如：投 1、3 号"
        aria-label="给这一步的修改意见或补充说明"
        maxLength={500}
        className="mt-2 h-8 text-[13px]"
      />

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Button size="sm" onClick={() => submit('approve')}>
          <Check size={11} />
          {item.isLast ? '通过并完成流程' : '通过，下一步'}
        </Button>
        <Button variant="outline" size="sm" onClick={() => submit('revise')}>
          <ArrowLeftRight size={11} />
          退回修改
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto text-danger hover:bg-danger/10 hover:text-danger"
          onClick={() => submit('cancel')}
        >
          <X size={11} />
          终止流程
        </Button>
      </div>

      <p className="mt-2 text-[12px] leading-relaxed text-ink-faint">
        通过后 Agent 才会进入下一步；退回会停在「{item.stageTitle ?? '当前阶段'}
        」按你的意见改完再提交；终止会结束整条流程。完整产出保存在「流程记录」里，发送、投递等动作仍会单独确认。
      </p>
    </div>
  );
}
