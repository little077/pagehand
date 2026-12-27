import { FileText, Loader2, MousePointer2, Sparkles } from 'lucide-react';
import { type RefObject, useMemo } from 'react';
import type { RunOutcome } from '@/lib/agent/run-outcome';
import type { ChatItem, RunProgress } from '@/lib/ipc/protocol';
import { renderSkillRef } from '@/lib/skills/prompt';
import { useI18n } from '../lib/i18n';
import { openVfsPage } from '../lib/open-vfs';
import { describeRun, groupConversation, runParts, type UserItem } from '../lib/runs';
import { AgentRun } from './AgentRun';
import { AssistantBubble } from './AssistantBubble';
import { ContextDivider } from './ContextDivider';
import { MessageActions } from './MessageActions';

interface MessageListProps {
  items: ChatItem[];
  busy: boolean;
  contentRef: RefObject<HTMLDivElement | null>;
  progress?: RunProgress | null;
  /** 本轮上下文占用比例，运行中的进度条按它推进，与底部上下文指示器同一口径。 */
  contextRatio?: number | null;
  /** 当前会话文件清单与 id，用来把回答里提到的文件渲染成可点链接。 */
  files?: readonly { path: string; previousPaths?: string[] }[];
  /** 已删除的路径：正文里提到时渲染成灰字。 */
  deleted?: readonly string[];
  /** 在某条消息处分叉：`include` 为 true 保留这一条，false 从这一条之前重来。 */
  onFork?: (itemId: string, include: boolean) => void;
  sessionId?: string | null;
}

function UserBubble({
  item,
  sessionId,
  onFork,
}: {
  item: UserItem;
  sessionId?: string | null;
  onFork?: () => void;
}) {
  const images = item.attachments ?? [];
  const files = item.files ?? [];
  const skills = item.skills ?? [];
  const elements = item.elements ?? [];
  const plainText = [skills.map(renderSkillRef).join(''), item.text].filter(Boolean).join('');
  return (
    <div className="ph-rise flex flex-col items-end gap-2.5">
      {skills.length > 0 ? (
        <div className="flex max-w-[86%] flex-wrap justify-end gap-1.5">
          {skills.map((skill) => (
            <span
              key={skill.name}
              title={skill.description || skill.name}
              className="inline-flex max-w-full items-center gap-1 rounded-[7px] border border-brand/30 bg-brand/[0.07] px-1.5 py-[1px] text-[13px] font-medium text-brand-strong"
            >
              <Sparkles size={10} className="flex-none" strokeWidth={1.9} />
              <span className="truncate">{skill.title}</span>
            </span>
          ))}
        </div>
      ) : null}
      {elements.length > 0 ? (
        <div className="flex max-w-[86%] flex-wrap justify-end gap-1.5">
          {elements.map((element) => (
            <span
              key={element.id}
              title={`${element.selector}${element.pageUrl ? ` · ${element.pageUrl}` : ''}`}
              className="inline-flex max-w-full items-center gap-1 rounded-[7px] border border-brand/30 bg-brand/[0.07] px-1.5 py-[1px] text-[13px] font-medium text-brand-strong"
            >
              <MousePointer2 size={10} className="flex-none" strokeWidth={1.9} />
              <span className="truncate">{element.label}</span>
            </span>
          ))}
        </div>
      ) : null}
      {files.length > 0 ? (
        <div className="flex max-w-[86%] flex-wrap justify-end gap-1.5">
          {files.map((file) => (
            <button
              key={file.path}
              type="button"
              onClick={() => openVfsPage(sessionId ?? null, file.path)}
              title={file.path}
              className="inline-flex max-w-full items-center gap-1 rounded-[7px] border border-line bg-surface px-2 py-1 text-[12px] text-ink-soft transition hover:border-line-strong hover:text-ink"
            >
              <FileText size={11} className="flex-none text-brand" />
              <span className="truncate">{file.name}</span>
              {file.pages ? (
                <span className="flex-none text-ink-faint">{file.pages} 页</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
      {images.length > 0 ? (
        <div className="flex max-w-[86%] flex-wrap justify-end gap-1.5">
          {images.map((image) => (
            <img
              key={image.id}
              src={`data:${image.mimeType};base64,${image.data}`}
              alt="截图附件"
              className="max-h-44 max-w-full rounded-xl border border-line bg-surface object-contain shadow-sm"
            />
          ))}
        </div>
      ) : null}
      {item.text ? (
        <div className="group/msg flex max-w-[86%] flex-col items-end">
          <div className="ph-chat-bubble rounded-[16px] rounded-br-[4px] bg-bubble px-3.5 py-2.5 text-ink">
            <p className="m-0 whitespace-pre-wrap">{item.text}</p>
          </div>
          <MessageActions
            align="end"
            getPlainText={() => plainText}
            markdown={plainText}
            onFork={onFork}
            forkLabel="从这里重来"
            forkDesc="只带这条之前的对话，换一种问法重新开始"
          />
        </div>
      ) : null}
    </div>
  );
}

function DeliveryStatus({ delivery }: { delivery: NonNullable<RunProgress['delivery']> }) {
  const t = useI18n();
  const { format, expected, candidates, check } = delivery;
  const label = format.toUpperCase();
  const rows = check?.rows;
  const difference = rows == null ? 0 : expected - rows;
  return (
    <div className="space-y-1 text-[13px] leading-relaxed text-ink-soft" role="status">
      <p className="font-medium">
        {candidates
          ? t('deliveryGoal', [label, String(expected), String(candidates)])
          : t('deliveryTarget', [label, String(expected)])}
      </p>
      {check &&
        (rows == null ? (
          <p className="text-warning">
            {t(
              check.status === 'invalid'
                ? 'deliveryInvalid'
                : check.status === 'ambiguous'
                  ? 'deliveryAmbiguous'
                  : check.status === 'missing'
                    ? 'deliveryMissing'
                    : 'deliveryUnreadable',
            )}
          </p>
        ) : check.status === 'matched' ? (
          <p>{t('deliveryMatched', String(rows))}</p>
        ) : (
          <p className="text-warning">
            {t('deliveryRows', String(rows))}{' '}
            {difference !== 0 &&
              t(
                difference > 0 ? 'deliveryShort' : 'deliveryExtra',
                String(Math.abs(difference)),
              )}{' '}
            {!!check.duplicates && t('deliveryDuplicates', String(check.duplicates))}
          </p>
        ))}
    </div>
  );
}

function OutcomeNotice({ outcome }: { outcome: RunOutcome }) {
  const t = useI18n();
  const { openTasks, unverifiedActions, csv } = outcome;
  return (
    <div className="space-y-1 text-[13px] leading-relaxed text-warning">
      {openTasks && <p>{t('runOpenTasks', String(openTasks))}</p>}
      {unverifiedActions && <p>{t('runUnverified', String(unverifiedActions))}</p>}
      {outcome.delivery && <DeliveryStatus delivery={outcome.delivery} />}
      {!outcome.delivery &&
        csv &&
        (csv.rows === null ? (
          <p>{t('runCsvMissing')}</p>
        ) : csv.rows !== csv.expected ? (
          <p>{t('runCsvMismatch', [String(csv.rows), String(csv.expected)])}</p>
        ) : (
          <p className="text-ink-soft">{t('runCsvMatched', String(csv.rows))}</p>
        ))}
    </div>
  );
}

export function MessageList({
  items,
  busy,
  contentRef,
  progress,
  contextRatio,
  files,
  deleted,
  onFork,
  sessionId,
}: MessageListProps) {
  const blocks = useMemo(() => groupConversation(items, { busy }), [items, busy]);
  return (
    <div ref={contentRef} className="space-y-4 px-3.5 py-3.5 pb-6">
      {blocks.map((block) => {
        if (block.kind === 'user') {
          return (
            <UserBubble
              key={block.item.id}
              item={block.item}
              sessionId={sessionId}
              onFork={onFork ? () => onFork(block.item.id, false) : undefined}
            />
          );
        }

        const { run } = block;
        const parts = runParts(run.items);
        const groups = parts.filter((part) => part.kind === 'tools');
        const single = groups.length === 1;
        const liveProgress = run.userId === progress?.userId ? progress : null;
        const toolsRunning = groups.some((part) =>
          part.tools.some((tool) => tool.status === 'running'),
        );
        const lastPart = parts.at(-1);
        const streamingText =
          lastPart?.kind === 'assistant' &&
          lastPart.status === 'streaming' &&
          lastPart.text.trim().length > 0;
        const waiting = run.status === 'running' && !toolsRunning && !streamingText;
        return (
          <div key={run.id} className="min-w-0 space-y-2.5">
            {parts.map((part) => {
              if (part.kind === 'context_divider') {
                return <ContextDivider key={part.id} item={part} />;
              }
              if (part.kind === 'tools') {
                return (
                  <AgentRun
                    key={part.id}
                    group={part}
                    run={run}
                    single={single}
                    progress={liveProgress}
                    contextRatio={contextRatio}
                  />
                );
              }
              const canFork = !busy && run.answer?.id === part.id && !!part.text.trim();
              return (
                <div key={part.id} className="min-w-0 space-y-1.5">
                  {part.reasoningSummary && (
                    <details className="rounded-lg bg-surface-soft px-2.5 py-2 text-[13px] text-ink-soft">
                      <summary className="cursor-pointer font-medium">模型推理摘要</summary>
                      <p className="mt-1.5 whitespace-pre-wrap break-words leading-relaxed">
                        {part.reasoningSummary}
                      </p>
                    </details>
                  )}
                  {(part.text.trim() || part.status === 'error') && (
                    <AssistantBubble
                      item={part}
                      files={files}
                      deleted={deleted}
                      sessionId={sessionId}
                      onFork={canFork && onFork ? () => onFork(part.id, true) : undefined}
                    />
                  )}
                </div>
              );
            })}
            {run.status === 'running' && liveProgress?.delivery && (
              <DeliveryStatus delivery={liveProgress.delivery} />
            )}
            {run.outcome && <OutcomeNotice outcome={run.outcome} />}
            {waiting && (
              <div className="flex items-center gap-1.5 px-0.5 py-1 text-[13px] font-semibold tracking-[0.01em] text-ink-soft">
                <Loader2 size={13} className="flex-shrink-0 animate-spin text-brand" />
                <span className="min-w-0 flex-1 truncate">{describeRun(run)}</span>
              </div>
            )}
            {!single &&
              (run.status === 'stopped' ||
                run.status === 'error' ||
                (groups.length > 1 && run.status === 'done')) && (
                <p className="text-[13px] text-ink-soft">{describeRun(run)}</p>
              )}
          </div>
        );
      })}
    </div>
  );
}
