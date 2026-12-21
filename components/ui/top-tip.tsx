import { cn } from '@/lib/utils';

interface TopTipProps {
  label: string;
  desc: string;
  /** 提示框相对图标的方向；顶栏图标往下弹，底部工具栏的图标往上弹。 */
  side?: 'bottom' | 'top';
  /** 提示框贴图标哪一侧；消息操作条在左侧时改为左对齐，否则会往左溢出被裁切。 */
  align?: 'left' | 'right';
}

// 纯 CSS hover 提示：跟随设计稿的两行结构（粗标签 + 小字说明 + 小箭头），
// 不引第三方 tooltip，hover 与键盘聚焦都会展开。
export function TopTip({ label, desc, side = 'bottom', align = 'right' }: TopTipProps) {
  const left = align === 'left';
  const origin = left
    ? side === 'bottom'
      ? 'origin-[13px_0]'
      : 'origin-[13px_100%]'
    : side === 'bottom'
      ? 'origin-[calc(100%-13px)_0]'
      : 'origin-[calc(100%-13px)_100%]';

  return (
    <span
      role="tooltip"
      className={cn(
        'pointer-events-none absolute z-30 flex flex-col gap-px whitespace-nowrap rounded-[10px] border border-line bg-surface px-2.5 pb-[7px] pt-1.5 text-left opacity-0 blur-[3px] shadow-[0_14px_30px_rgb(var(--ph-shadow-rgb)_/_20%),0_2px_5px_rgb(var(--ph-shadow-rgb)_/_6%),0_1px_0_var(--ph-highlight)_inset] transition-[opacity,transform,filter] duration-150',
        'scale-[0.97] group-hover:opacity-100 group-hover:blur-none group-hover:scale-100 group-focus-visible:opacity-100 group-focus-visible:blur-none group-focus-visible:scale-100',
        'group-hover:delay-100 group-focus-visible:delay-100',
        left ? 'left-[-4px]' : 'right-[-4px]',
        side === 'bottom' ? 'top-[calc(100%+9px)]' : 'bottom-[calc(100%+9px)]',
        origin,
      )}
    >
      <span className="font-serif text-[11.5px] font-semibold leading-snug text-ink">{label}</span>
      <span className="text-[9px] leading-relaxed text-ink-soft">{desc}</span>
      <span
        aria-hidden="true"
        className={cn(
          'absolute size-2 rotate-45 border border-line bg-surface',
          left ? 'left-[13px]' : 'right-[13px]',
          side === 'bottom'
            ? 'top-[-4px] border-b-0 border-r-0 rounded-tl-[2px]'
            : 'bottom-[-4px] border-l-0 border-t-0 rounded-br-[2px]',
        )}
      />
    </span>
  );
}
