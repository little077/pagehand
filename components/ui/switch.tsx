import { cn } from '@/lib/utils';

interface SwitchProps {
  id?: string;
  label: string;
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * 开关：原生 button + role="switch"。36×20 轨道内嵌 16px 滑块，
 * 关闭态是描边灰，开启态是成功绿；禁用时只降透明度，不改变语义。
 */
export function Switch({ id, label, checked, onCheckedChange, disabled, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange?.(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full outline-none transition-colors duration-200',
        'focus-visible:ring-2 focus-visible:ring-brand/25 focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
        checked ? 'bg-success' : 'bg-line-strong',
        disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none block size-4 rounded-full bg-white shadow-[0_1px_3px_rgb(var(--ph-shadow-ink-rgb)_/_26%)] transition-transform duration-200 ease-out',
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]',
        )}
      />
    </button>
  );
}
