import { useParams } from 'react-router';

import { HoldFix } from '@/components/features/runs/HoldFix';
import { formatDate } from '@/lib/date-format';
import { nonEmpty } from '@/lib/non-empty';
import { type Run, waitReason } from '@/lib/run';
import { holdCauseOf, pausedWordsOf } from '@/lib/run-waiting';
import { since } from '@/lib/since';

type RunRunnerNoticeProps = {
  run: Pick<Run, 'state' | 'waiting'>;
};

export function RunRunnerNotice({ run }: RunRunnerNoticeProps) {
  const { slug } = useParams();
  const reason = waitReason(run);
  const paused = run.state === 'queued' ? pausedWordsOf(run.waiting) : null;
  const held = holdCauseOf(run.waiting);

  if (nonEmpty(paused)) {
    return (
      <p
        role="status"
        aria-label="Why the run waits"
        data-slot="run-runner"
        className="px-3 pb-2 text-muted-foreground text-xs"
      >
        {paused}
        {held !== null && nonEmpty(slug) && (
          <>
            {' '}
            <HoldFix slug={slug} cause={held} />
          </>
        )}
      </p>
    );
  }

  if (nonEmpty(reason) && run.waiting) {
    return (
      <p
        role="status"
        aria-label="Why the run waits"
        data-slot="run-runner"
        className="px-3 pb-2 text-muted-foreground text-xs"
      >
        <span className="font-medium text-foreground">Waiting:</span> {reason}{' '}
        <time
          dateTime={run.waiting.since}
          title={formatDate(new Date(run.waiting.since), {
            dateStyle: 'medium',
            timeStyle: 'short',
          })}
        >
          ({since(run.waiting.since)})
        </time>
      </p>
    );
  }

  return null;
}
