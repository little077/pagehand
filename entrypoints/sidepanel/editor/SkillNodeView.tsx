import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { Sparkles, X } from 'lucide-react';
import { type MouseEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const TIP_WIDTH = 248;
const TIP_MARGIN = 8;

/**
 * 技能引用块：只读的 chip，带删除按钮和悬停说明。
 * 不提供编辑入口——想换技能就删掉重新用 `/` 选，避免把块改成和真实技能不一致的文本。
 */
export function SkillNodeView({ node, deleteNode, selected }: ReactNodeViewProps) {
  const name = String(node.attrs.name ?? '');
  const title = String(node.attrs.title ?? '') || name;
  const description = String(node.attrs.description ?? '').trim();
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);

  // 编辑器本身是可滚动容器，浮层必须挂到 body 才不会被裁掉；一滚就关，避免位置对不上。
  useEffect(() => {
    if (!anchor) return;
    const close = () => setAnchor(null);
    window.addEventListener('scroll', close, true);
    return () => window.removeEventListener('scroll', close, true);
  }, [anchor]);

  const open = anchor !== null && description !== '';
  const left = anchor
    ? Math.max(TIP_MARGIN, Math.min(anchor.left, window.innerWidth - TIP_WIDTH - TIP_MARGIN))
    : 0;

  return (
    <>
      <NodeViewWrapper
        as="span"
        contentEditable={false}
        className={cn(
          'ph-composer-skill group inline-flex max-w-full select-none items-center gap-1 rounded-[7px] border px-1.5 py-[1px] align-middle text-[13px] font-medium transition',
          selected
            ? 'border-brand/60 bg-brand/[0.12] text-brand-strong'
            : 'border-brand/30 bg-brand/[0.07] text-brand-strong',
        )}
        onMouseEnter={(event: MouseEvent<HTMLElement>) => {
          if (!description) return;
          const rect = event.currentTarget.getBoundingClientRect();
          setAnchor({ left: rect.left, top: rect.top });
        }}
        onMouseLeave={() => setAnchor(null)}
      >
        <Sparkles size={10} className="flex-none" strokeWidth={1.9} />
        <span className="truncate">{title}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`移除技能 ${title}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => deleteNode()}
          className="size-3.5 flex-none rounded-full p-0 text-brand-strong/55 opacity-60 transition-opacity hover:bg-brand/15 hover:text-danger group-hover:opacity-100 focus-visible:opacity-100"
        >
          <X size={8} />
        </Button>
      </NodeViewWrapper>

      {open &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              left,
              bottom: window.innerHeight - anchor.top + 8,
              width: TIP_WIDTH,
            }}
            className="pointer-events-none z-50 rounded-[10px] border border-line bg-surface px-2.5 pb-2 pt-1.5 text-left shadow-[0_14px_30px_rgb(var(--ph-shadow-rgb)_/_20%),0_1px_0_var(--ph-highlight)_inset]"
          >
            <p className="font-serif text-[13px] font-semibold leading-snug text-ink">{title}</p>
            <p className="mt-1 line-clamp-5 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ink-soft">
              {description}
            </p>
            <p className="mt-1 truncate text-[12px] text-ink-faint">{name}</p>
          </div>,
          document.body,
        )}
    </>
  );
}
