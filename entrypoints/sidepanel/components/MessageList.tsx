import { FileText } from 'lucide-react';
import { type RefObject, useMemo } from 'react';
import type { BudgetSnapshot } from '@/lib/agent/budget';
import type { ChatItem } from '@/lib/ipc/protocol';
import { openVfsPage } from '../lib/open-vfs';
import { groupConversation, type UserItem } from '../lib/runs';
import { AgentRun } from './AgentRun';
import { AssistantBubble } from './AssistantBubble';
import { ContextDivider } from './ContextDivider';

interface MessageListProps {
  items: ChatItem[];
  busy: boolean;
  contentRef: RefObject<HTMLDivElement | null>;
  budget?: BudgetSnapshot | null;
  /** 当前会话文件清单与 id，用来把回答里提到的文件渲染成可点链接。 */
  files?: readonly { path: string }[];
  sessionId?: string | null;
}

function UserBubble({ item, sessionId }: { item: UserItem; sessionId?: string | null }) {
  const images = item.attachments ?? [];
  const files = item.files ?? [];
  return (
    <div className="ph-rise flex flex-col items-end gap-2.5">
      {files.length > 0 ? (
        <div className="flex max-w-[86%] flex-wrap justify-end gap-1.5">
          {files.map((file) => (
            <button
              key={file.path}
              type="button"
              onClick={() => openVfsPage(sessionId ?? null, file.path)}
              title={file.path}
              className="inline-flex max-w-full items-center gap-1 rounded-[7px] border border-line bg-surface px-2 py-1 text-[9.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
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
        <div className="max-w-[86%] rounded-[16px] rounded-br-[4px] bg-bubble px-3.5 py-2.5 text-[12.5px] leading-[1.7] text-ink">
          <p className="m-0 whitespace-pre-wrap">{item.text}</p>
        </div>
      ) : null}
    </div>
  );
}

export function MessageList({
  items,
  busy,
  contentRef,
  budget,
  files,
  sessionId,
}: MessageListProps) {
  const blocks = useMemo(() => groupConversation(items, { busy }), [items, busy]);
  const lastRunId = useMemo(() => {
    for (let index = blocks.length - 1; index >= 0; index -= 1) {
      const block = blocks[index];
      if (block?.kind === 'run') return block.run.id;
    }
    return null;
  }, [blocks]);

  return (
    <div ref={contentRef} className="space-y-4 px-3.5 py-3.5 pb-6">
      {blocks.map((block) => {
        if (block.kind === 'user') {
          return <UserBubble key={block.item.id} item={block.item} sessionId={sessionId} />;
        }
        if (block.kind === 'divider') {
          return <ContextDivider key={block.item.id} item={block.item} />;
        }

        const { run } = block;
        const liveBudget = run.id === lastRunId ? budget : null;

        // 没有工具调用的纯问答不套运行块，保持简单对话的阅读节奏。
        if (run.tools.length === 0) {
          const waiting = run.status === 'running' && !run.answer && run.notes.length === 0;
          if (waiting) {
            return <AgentRun key={run.id} run={run} budget={liveBudget} />;
          }
          return (
            <div key={run.id} className="space-y-3.5">
              {run.notes.map((note) => (
                <AssistantBubble key={note.id} item={note} files={files} sessionId={sessionId} />
              ))}
              {run.answer && (
                <AssistantBubble item={run.answer} files={files} sessionId={sessionId} />
              )}
            </div>
          );
        }

        return (
          <div key={run.id} className="space-y-3.5">
            <AgentRun run={run} budget={liveBudget} />
            {run.answer && (
              <AssistantBubble item={run.answer} files={files} sessionId={sessionId} />
            )}
          </div>
        );
      })}
    </div>
  );
}
