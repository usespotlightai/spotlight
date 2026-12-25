import { FailureSlices } from '@/components/features/insights/FailureSlices';
import { InsightsLink } from '@/components/features/insights/InsightsLink';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import {
  type FailureReasons,
  formatRunFailure,
  formatTaskFailure,
  type StationReport,
} from '@/lib/insights';
import { runPath } from '@/lib/run';
import { cn } from '@/lib/utils';

const LINK = 'hover:underline';

type StationFailuresProps = {
  slug: string;
  teamId: string;
  report: FailureReasons & Pick<StationReport, 'stationId'>;
};

export function StationFailures({
  slug,
  teamId,
  report,
}: StationFailuresProps) {
  const both = report.runFailures.length > 0 && report.taskFailures.length > 0;

  return (
    <div className={cn('grid gap-4', both && '@3xl/pane:grid-cols-2')}>
      {report.runFailures.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          {both && (
            <p className="text-xs text-muted-foreground">
              {t('insights.stationFailures.runFailures')}
            </p>
          )}
          <FailureSlices
            label={t('insights.stationFailures.runFailures')}
            tooltipOf={(share) =>
              t('insights.stationFailures.shareOfTheFailedRuns', { share })
            }
            slices={report.runFailures.map((failure) => {
              const [only] = failure.runIds;
              const shown = formatRunFailure(failure);

              return {
                key: failure.failure ?? 'without-failure',
                count: failure.runs,
                title: shown,
                label:
                  only && failure.runIds.length === 1 ? (
                    <TrailLink
                      to={runPath(slug, teamId, only)}
                      className={LINK}
                    >
                      {shown}
                    </TrailLink>
                  ) : (
                    <InsightsLink
                      tab="traces"
                      filter={{
                        stationId: report.stationId,
                        outcome: 'failed',
                      }}
                    >
                      {shown}
                    </InsightsLink>
                  ),
              };
            })}
          />
        </div>
      )}

      {report.taskFailures.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          {both && (
            <p className="text-xs text-muted-foreground">
              {t('insights.stationFailures.taskFailures')}
            </p>
          )}
          <FailureSlices
            label={t('insights.stationFailures.taskFailures')}
            tooltipOf={(share) =>
              t('insights.stationFailures.shareOfTheTaskFailures', { share })
            }
            slices={report.taskFailures.map((failure) => {
              const [only] = failure.taskIds;
              const shown = formatTaskFailure(failure);

              return {
                key: `${failure.source}:${failure.code}`,
                count: failure.occurrences,
                title:
                  failure.maxInARow > 1
                    ? t('insights.stationFailures.failureInARow', {
                        failure: shown,
                        count: failure.maxInARow,
                      })
                    : shown,
                label: (
                  <>
                    {only && failure.taskIds.length === 1 ? (
                      <InsightsLink tab="traces" filter={{ taskId: only }}>
                        {shown}
                      </InsightsLink>
                    ) : (
                      shown
                    )}
                    {failure.maxInARow > 1 && (
                      <span className="text-muted-foreground">
                        {t('insights.stationFailures.inARow', {
                          count: failure.maxInARow,
                        })}
                      </span>
                    )}
                  </>
                ),
              };
            })}
          />
        </div>
      )}
    </div>
  );
}
