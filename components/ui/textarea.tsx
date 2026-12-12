import type * as React from 'react';
import { cn } from '@/lib/utils';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'min-h-20 w-full min-w-0 resize-y rounded-lg border border-line-strong bg-surface px-2.5 py-2 text-[11.5px] leading-relaxed text-ink outline-none transition placeholder:text-ink-faint focus-visible:border-brand-strong/75 focus-visible:ring-2 focus-visible:ring-brand/10 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:ring-danger/15',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
