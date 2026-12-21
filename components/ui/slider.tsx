import type * as React from 'react';
import { cn } from '@/lib/utils';

interface SliderProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'defaultValue' | 'onChange'
  > {
  value: number;
  min: number;
  max: number;
  step?: number;
  onValueChange: (value: number) => void;
}

/** 原生 range 的薄封装：统一主题色与键盘可达性，业务组件不直接写裸 input。 */
function Slider({ value, min, max, step = 1, onValueChange, className, ...props }: SliderProps) {
  return (
    <input
      {...props}
      type="range"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(event) => onValueChange(Number(event.target.value))}
      className={cn(
        'h-4 w-full cursor-pointer accent-brand disabled:cursor-not-allowed disabled:opacity-45',
        className,
      )}
    />
  );
}

export { Slider };
