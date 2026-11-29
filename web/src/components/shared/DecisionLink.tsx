import type { ComponentProps } from 'react';

import { ButtonLink } from '@/components/ui/button-link';
import { cn } from '@/lib/utils';

export function DecisionLink({
  className,
  ...props
}: ComponentProps<typeof ButtonLink>) {
  return (
    <ButtonLink
      variant="ghost"
      className={cn(
        'min-w-18 text-muted-foreground hover:text-foreground',
        className,
      )}
      {...props}
    />
  );
}
