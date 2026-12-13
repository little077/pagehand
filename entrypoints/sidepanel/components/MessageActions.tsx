import { Check, Copy, FileCode, GitFork } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { TopTip } from '@/components/ui/top-tip';
import { cn } from '@/lib/utils';
import { copyToClipboard } from '../lib/clipboard';

type CopyKind = 'text' | 'markdown';

interface MessageActionsProps {
  /** 点击时才取：回答的纯文本要以渲染结果为准，不能直接拿 markdown 原文。 */
  getPlainText: () => string;
  /** markdown 原文：保留标题、代码块围栏和链接地址。 */
  markdown: string;
  /** 跟随消息方向：回答靠左，操作条也在左；用户消息靠右，操作条在右。 */
  align?: 'start' | 'end';
  /** 有值才出现「分叉」按钮：回答上表示保留到此条，用户消息上表示从这条重来。 */
  onFork?: () => void;
  /** 分叉按钮的说明；两种落点语义不同，文案跟着传。 */
  forkLabel?: string;
  forkDesc?: string;
  className?: string;
}

const COPIED_MS = 1600;

export function MessageActions({
  getPlainText,
  markdown,
  align = 'end',
  onFork,
  forkLabel = '在此分叉',
  forkDesc = '复制到这条回答为止，文件和对话一起带走',
  className,
}: MessageActionsProps) {
  const [copied, setCopied] = useState<CopyKind | null>(null);
  const timer = useRef<number | null>(null);
  const tipAlign = align === 'start' ? 'left' : 'right';

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  const copy = useCallback(
    async (kind: CopyKind) => {
      const text = (kind === 'text' ? getPlainText() : markdown).trim();
      if (!text) return;

      const done = await copyToClipboard(text);
      if (!done) return;

      setCopied(kind);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(null), COPIED_MS);
    },
    [getPlainText, markdown],
  );

  return (
    <div
      className={cn(
        'mt-1 flex h-6 items-center gap-0.5 opacity-0 transition-opacity duration-150',
        align === 'start' ? 'justify-start' : 'justify-end',
        'group-hover/msg:opacity-100 focus-within:opacity-100',
        className,
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="复制文字"
        className="group relative text-ink-faint hover:text-ink"
        onClick={() => void copy('text')}
      >
        {copied === 'text' ? (
          <Check size={13} className="text-success" />
        ) : (
          <Copy size={13} strokeWidth={1.8} />
        )}
        <TopTip
          side="top"
          align={tipAlign}
          label={copied === 'text' ? '已复制' : '复制'}
          desc={copied === 'text' ? '文字已在剪贴板' : '复制成可直接粘贴的纯文本'}
        />
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="复制 Markdown"
        className="group relative text-ink-faint hover:text-ink"
        onClick={() => void copy('markdown')}
      >
        {copied === 'markdown' ? (
          <Check size={13} className="text-success" />
        ) : (
          <FileCode size={13} strokeWidth={1.8} />
        )}
        <TopTip
          side="top"
          align={tipAlign}
          label={copied === 'markdown' ? '已复制' : '复制 Markdown'}
          desc={copied === 'markdown' ? 'Markdown 已在剪贴板' : '保留标题、代码块和链接写法'}
        />
      </Button>

      {onFork ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={forkLabel}
          className="group relative text-ink-faint hover:text-ink"
          onClick={onFork}
        >
          <GitFork size={12} strokeWidth={1.9} />
          <TopTip side="top" align={tipAlign} label={forkLabel} desc={forkDesc} />
        </Button>
      ) : null}
    </div>
  );
}
