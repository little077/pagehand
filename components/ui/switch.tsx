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
        'relative h-[18px] w-[30px] flex-shrink-0 rounded-full transition',
        checked ? 'bg-success' : 'bg-line-strong',
        disabled && 'cursor-not-allowed opacity-75',
        className,
      )}
    >
      <span
        className={cn(
          'absolute top-[3px] size-3 rounded-full bg-surface shadow-sm transition-transform',
          checked ? 'left-[15px]' : 'left-[3px]',
        )}
      />
    </button>
  );
}
