import type { ReactNode } from 'react';

import { Tag } from '@/components/shared/Tag';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { HostImageResponseDto } from '@/lib/api';
import { cn } from '@/lib/utils';

export function UnavailableImagesPill({
  unavailable,
  children,
  className,
}: {
  unavailable: readonly HostImageResponseDto[];
  children: ReactNode;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- the trigger renders this button around its children
          <button
            type="button"
            className={cn(
              'flex shrink-0 cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
              className,
            )}
          />
        }
      >
        <Tag
          size="compact"
          className="min-w-0 shrink border-destructive/30 text-destructive"
        >
          <span className="truncate">{children}</span>
        </Tag>
      </TooltipTrigger>
      <TooltipContent className="flex max-w-80 flex-col gap-1">
        {unavailable.map((image) => (
          <span key={image.image} className="break-words">
            <span className="font-medium">{image.image}</span>
            <br />
            {image.unavailableReason}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
