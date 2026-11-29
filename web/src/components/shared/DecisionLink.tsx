import type { ComponentProps } from 'react';

import { ButtonLink } from '@/components/ui/button-link';
import { cn } from '@/lib/utils';

export function DecisionLink({
  className,
  variant = 'ghost',
  ...props
}: ComponentProps<typeof ButtonLink>) {
  const quiet = variant === 'ghost';

  return (
    <ButtonLink
      variant={variant}
      className={cn(
        'min-w-18',
        quiet && 'text-muted-foreground hover:text-foreground',
        className,
      )}
      {...props}
    />
  );
}
