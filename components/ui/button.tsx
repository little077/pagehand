import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] text-[11.5px] font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-brand/25 disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default:
          'bg-brand text-white shadow-[0_3px_10px_rgb(var(--ph-brand-rgb)_/_24%)] hover:bg-brand-pressed',
        destructive: 'bg-danger text-white hover:bg-danger/90',
        outline:
          'border border-line-strong bg-surface text-ink-soft hover:border-brand/40 hover:text-ink',
        secondary: 'bg-surface-soft text-ink hover:bg-line/70',
        ghost: 'text-ink-soft hover:bg-ink/[0.045] hover:text-ink',
        link: 'text-brand-strong underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-3.5',
        sm: 'h-7 rounded-lg px-2.5 text-[10.5px]',
        lg: 'h-10 px-5',
        icon: 'size-8',
        'icon-sm': 'size-6 rounded-md [&_svg:not([class*=size-])]:size-3.5',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : 'button';

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
