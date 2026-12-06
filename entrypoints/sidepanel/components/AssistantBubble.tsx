import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ChatItem } from '@/lib/ipc/protocol';
import { cn } from '@/lib/utils';

type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>;

export function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-0.5" role="status" aria-label="正在生成">
      <span className="size-1.5 animate-bounce rounded-full bg-ink-faint [animation-delay:-0.24s]" />
      <span className="size-1.5 animate-bounce rounded-full bg-ink-faint [animation-delay:-0.12s]" />
      <span className="size-1.5 animate-bounce rounded-full bg-ink-faint" />
    </span>
  );
}

export function AssistantBubble({ item }: { item: AssistantItem }) {
  const empty = item.text.trim().length === 0;

  return (
    <div
      className={cn(
        'ph-rise min-w-0',
        item.status === 'error' && 'rounded-[10px] bg-danger/[0.04] px-3 py-2.5',
      )}
    >
      {empty && item.status === 'streaming' ? (
        <TypingDots />
      ) : (
        <div className="ph-markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.text}</ReactMarkdown>
          {item.status === 'streaming' && <span className="ph-caret" />}
        </div>
      )}
      {item.error && <p className="mt-2 text-[10px] leading-relaxed text-danger">{item.error}</p>}
    </div>
  );
}
