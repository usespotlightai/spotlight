import { useParams } from 'react-router';

import { HoldFix } from '@/components/features/runs/HoldFix';
import { PlatformPoolOff } from '@/components/features/runs/PlatformPoolOff';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { usePlatformPool } from '@/hooks/usePlatformPool';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { type Run, waitReason } from '@/lib/run';
import { heldHarnessOf, pausedWordsOf } from '@/lib/run-waiting';
import { since } from '@/lib/since';

type RunRunnerNoticeProps = {
  run: Pick<Run, 'state' | 'waiting'>;
};

export function RunRunnerNotice({ run }: RunRunnerNoticeProps) {
  const { slug } = useParams();
  const { data: harnesses } = useHarnesses();
  const reason = waitReason(run, harnesses);
  const paused = run.state === 'queued' ? pausedWordsOf(run.waiting) : null;
  const held = heldHarnessOf(run.waiting);
  const platformPool = usePlatformPool(slug);
  const off =
    run.waiting?.reason === 'platform-pool-disabled' &&
    platformPool !== null &&
    nonEmpty(slug);

  if (nonEmpty(paused)) {
    return (
      <p
        role="status"
        aria-label={t('runs.runRunnerNotice.label')}
        data-slot="run-runner"
        className="px-3 pb-2 text-muted-foreground text-xs"
      >
        {paused}
        {held !== null && nonEmpty(slug) && (
          <>
            {' '}
            <HoldFix slug={slug} held={held} />
          </>
        )}
      </p>
    );
  }

  if (nonEmpty(reason) && run.waiting) {
    return (
      <p
        role="status"
        aria-label={t('runs.runRunnerNotice.label')}
        data-slot="run-runner"
        className="px-3 pb-2 text-muted-foreground text-xs"
      >
        <span className="font-medium text-foreground">
          {t('runs.runRunnerNotice.waiting')}
        </span>{' '}
        {off ? (
          <PlatformPoolOff slug={slug} platformPool={platformPool} what="run" />
        ) : (
          reason
        )}{' '}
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
