import { Button } from '@/components/ui/button';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { useTriedToStartRun } from '@/hooks/api/useSendMessage';
import { useStartTaskRun } from '@/hooks/api/useStartTaskRun';
import { formatHarness } from '@/lib/harness-name';
import { t } from '@/lib/i18n';

type RunNotStartedNoticeProps = {
  teamId: string;
  taskId: string;
  station: string;
  harness: string;
};

export function RunNotStartedNotice({
  teamId,
  taskId,
  station,
  harness,
}: RunNotStartedNoticeProps) {
  const start = useStartTaskRun();
  const { data: harnesses } = useHarnesses();
  const agent = formatHarness(harnesses, harness);
  const still = useTriedToStartRun(taskId);

  return (
    <div
      role="status"
      aria-label={t('runs.runNotStartedNotice.theRunDidNotStart')}
      data-slot="run-not-started"
      className="flex items-center justify-between gap-3 px-3 pb-2"
    >
      <p className="text-muted-foreground text-xs">
        {start.isError
          ? t('runs.runNotStartedNotice.sorrySpotlightCouldNotTry')
          : still
            ? t('runs.runNotStartedNotice.spotlightStillCannotStart', {
                agent,
                station,
              })
            : t('runs.runNotStartedNotice.spotlightCannotStart', {
                agent,
                station,
              })}
      </p>

      <Button
        type="button"
        variant="outline"
        className="shrink-0"
        disabled={start.isPending}
        onClick={() => start.mutate({ teamId, taskId })}
      >
        {t('runs.runNotStartedNotice.tryAgain')}
      </Button>
    </div>
  );
}
