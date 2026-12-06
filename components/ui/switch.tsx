import { cn } from '@/lib/utils';

interface SwitchProps {
  id?: string;
  label: string;
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}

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
        'relative h-[22px] w-[38px] flex-shrink-0 rounded-full border transition',
        checked ? 'border-brand bg-brand' : 'border-line-strong bg-surface-soft',
        disabled && 'cursor-not-allowed opacity-55',
        className,
      )}
    >
      <span
        className={cn(
          'absolute left-[2px] top-[2px] size-4 rounded-full bg-surface shadow-sm transition-transform',
          checked && 'translate-x-4',
        )}
      />
    </button>
  );
}
