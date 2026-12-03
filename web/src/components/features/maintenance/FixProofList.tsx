import {
  CircleCheck,
  CircleMinus,
  CircleX,
  type LucideIcon,
} from 'lucide-react';

import {
  type FixProofTone,
  type FixProofView,
  fixProofToneOf,
} from '@/lib/maintenance';
import { cn } from '@/lib/utils';

const ICONS: Record<FixProofTone, { icon: LucideIcon; className: string }> = {
  success: { icon: CircleCheck, className: 'text-outcome-done' },
  failure: { icon: CircleX, className: 'text-destructive' },
  neutral: { icon: CircleMinus, className: 'text-muted-foreground' },
};

type FixProofListProps = {
  proofs: readonly FixProofView[];
  // Shows each verdict's summary below its title.
  detailed?: boolean;
  className?: string;
};

// Spotlight's verdict on whether the open pull requests of a maintenance fix show that it removes the pattern's cause: the same words as the check it posts on GitHub.
export function FixProofList({
  proofs,
  detailed = false,
  className,
}: FixProofListProps) {
  return (
    <ul data-slot="fix-proofs" className={cn('flex flex-col gap-1', className)}>
      {proofs.map((proof) => {
        const { icon: Icon, className: ink } = ICONS[proof.tone];

        return (
          <li
            key={proof.key}
            data-tone={proof.tone}
            className="flex items-start gap-2 text-sm leading-6"
            title={detailed ? undefined : proof.summary}
          >
            <Icon
              role="img"
              aria-label={fixProofToneOf(proof.tone)}
              className={cn('mt-1 size-4 shrink-0', ink)}
            />
            <span className="min-w-0">
              <span className="text-muted-foreground">{proof.pullRequest}</span>{' '}
              <span className="text-foreground">{proof.title}</span>
              {detailed && (
                <span className="mt-0.5 block whitespace-pre-wrap text-muted-foreground">
                  {proof.summary}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
