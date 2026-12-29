import { Blocks } from 'lucide-react';

import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

export function IntegrationLogo({
  logo,
  name,
  className,
}: {
  logo: string | null;
  name: string;
  className?: string;
}) {
  if (!nonEmpty(logo)) {
    return (
      // Padded, so that its lines are as thin as those of the other icons.
      <Blocks
        strokeWidth={1.75}
        className={cn(
          'size-5 shrink-0 p-0.5 text-muted-foreground/70',
          className,
        )}
        aria-hidden
      />
    );
  }

  return (
    <img
      src={logo}
      alt={name}
      referrerPolicy="no-referrer"
      draggable={false}
      className={cn('size-5 shrink-0 object-contain', className)}
    />
  );
}
