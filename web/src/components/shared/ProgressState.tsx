import { CircleDashed, CircleStop, Clock } from 'lucide-react';

import { Tag } from '@/components/shared/Tag';
import { nonEmpty } from '@/lib/non-empty';
import type { Progress } from '@/lib/run';
import { type RunWaiting, usageLimitWordsOf } from '@/lib/run-waiting';

type ProgressStateProps = {
  progress: Progress;
  // Why a queued run waits, so that a run held for a usage limit says so rather than only that it is queued.
  waiting?: RunWaiting | null;
};

export function ProgressState({ progress, waiting }: ProgressStateProps) {
  const limited = progress === 'queued' ? usageLimitWordsOf(waiting) : null;

  if (nonEmpty(limited)) {
    return (
      <Tag lead={<Clock className="size-3.5 shrink-0" aria-hidden />}>
        <span title={limited}>Waiting for the usage limit to reset</span>
      </Tag>
    );
  }

  if (progress === 'stopping') {
    return (
      <Tag lead={<CircleStop className="size-3.5 shrink-0" aria-hidden />}>
        Stopping
      </Tag>
    );
  }

  return progress === 'queued' ? (
    <Tag lead={<Clock className="size-3.5 shrink-0" aria-hidden />}>Queued</Tag>
  ) : (
    <Tag lead={<CircleDashed className="size-3.5 shrink-0" aria-hidden />}>
      In progress
    </Tag>
  );
}
