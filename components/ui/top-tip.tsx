import { cn } from '@/lib/utils';

interface TopTipProps {
  label: string;
  desc: string;
  /** 提示框相对图标的方向；顶栏图标往下弹，底部工具栏的图标往上弹。 */
  side?: 'bottom' | 'top';
}

// 纯 CSS hover 提示：跟随设计稿的两行结构（粗标签 + 小字说明 + 小箭头），
// 不引第三方 tooltip，hover 与键盘聚焦都会展开。
export function TopTip({ label, desc, side = 'bottom' }: TopTipProps) {
  return (
    <span
      role="tooltip"
      className={cn(
        'pointer-events-none absolute right-[-4px] z-30 flex flex-col gap-px whitespace-nowrap rounded-[10px] border border-line bg-surface px-2.5 pb-[7px] pt-1.5 text-left opacity-0 blur-[3px] shadow-[0_14px_30px_rgb(58_42_24_/_20%),0_2px_5px_rgb(58_42_24_/_6%),0_1px_0_#fff_inset] transition-[opacity,transform,filter] duration-150',
        'scale-[0.97] group-hover:opacity-100 group-hover:blur-none group-hover:scale-100 group-focus-visible:opacity-100 group-focus-visible:blur-none group-focus-visible:scale-100',
        'group-hover:delay-100 group-focus-visible:delay-100',
        side === 'bottom'
          ? 'top-[calc(100%+9px)] origin-[calc(100%-13px)_0]'
          : 'bottom-[calc(100%+9px)] origin-[calc(100%-13px)_100%]',
      )}
    >
      <span className="font-serif text-[11.5px] font-semibold leading-snug text-ink">{label}</span>
      <span className="text-[9px] leading-relaxed text-ink-soft">{desc}</span>
      <span
        aria-hidden="true"
        className={cn(
          'absolute right-[13px] size-2 rotate-45 border border-line bg-surface',
          side === 'bottom'
            ? 'top-[-4px] border-b-0 border-r-0 rounded-tl-[2px]'
            : 'bottom-[-4px] border-l-0 border-t-0 rounded-br-[2px]',
        )}
      />
    </span>
  );
}
