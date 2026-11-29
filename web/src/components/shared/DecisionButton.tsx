import type { ComponentProps } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function DecisionButton({
  className,
  variant = 'outline',
  ...props
}: ComponentProps<typeof Button>) {
  const quiet = variant === 'outline';

  return (
    <Button
      variant={quiet ? 'ghost' : variant}
      className={cn(
        'min-w-18',
        quiet && 'text-muted-foreground hover:text-foreground',
        className,
      )}
      {...props}
    />
  );
}
