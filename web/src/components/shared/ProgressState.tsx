import { CircleDashed, CircleStop, Clock } from 'lucide-react';

import { Tag } from '@/components/shared/Tag';
import type { Progress } from '@/lib/run';

export function ProgressState({ progress }: { progress: Progress }) {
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
