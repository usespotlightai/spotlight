import { BeforeAfterSkeleton } from '@/components/features/insights/changes/BeforeAfterSkeleton';
import { ConfigChangeOutcomeSection } from '@/components/features/insights/changes/ConfigChangeOutcomeSection';
import { ConfigPlan } from '@/components/features/insights/changes/ConfigPlan';
import { TallyComparison } from '@/components/features/insights/TallyComparison';
import { ImproveStationLink } from '@/components/features/stations/ImproveStationLink';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { ButtonLink } from '@/components/ui/button-link';
import { useInsightsChanges } from '@/hooks/api/useInsightsChanges';
import { configPlan } from '@/lib/config-plan';
import { t } from '@/lib/i18n';
import {
  type InsightsPeriod,
  type StationNames,
  targetStationOf,
} from '@/lib/insights';
import { type ChangeAt, markerOf } from '@/lib/insights-changes';
import { failed, loading } from '@/lib/query';
import { stationPath } from '@/lib/station';
import { configChangesOf } from '@/lib/station-config';

type BeforeAfterProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
  change: ChangeAt;
  names: StationNames;
};

export function BeforeAfter({
  slug,
  teamId,
  period,
  change,
  names,
}: BeforeAfterProps) {
  const changes = useInsightsChanges(teamId, period);
  const named = names.get(change.stationId);

  if (loading(changes)) {
    return <BeforeAfterSkeleton />;
  }

  if (failed(changes) || !changes.data) {
    return (
      <CouldNotLoad
        what={t('insights.beforeAfter.theChange')}
        retrying={changes.isFetching}
        onRetry={() => void changes.refetch()}
        className="items-start"
      />
    );
  }

  const marker = markerOf(changes.data, change);

  if (!marker) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-muted-foreground text-sm">
          {t('insights.beforeAfter.thisChangeIsOutsideThe')}
        </p>
        {named && (
          <ButtonLink
            variant="outline"
            to={stationPath(slug, teamId, named.lineId, named.stationId)}
          >
            {t('insights.beforeAfter.openTheStation')}
          </ButtonLink>
        )}
      </div>
    );
  }

  return (
    <div data-slot="before-after" className="flex flex-col gap-5">
      <ConfigChangeOutcomeSection
        teamId={teamId}
        period={period}
        change={change}
      />

      <section className="flex flex-col gap-1">
        <h3 className="font-medium text-foreground text-sm">
          {t('insights.beforeAfter.whatChanged')}
        </h3>
        {marker.changes.length > 0 ? (
          <ConfigPlan entries={configPlan(configChangesOf(marker.changes))} />
        ) : (
          <p className="text-muted-foreground text-sm">
            {t('insights.beforeAfter.configNotOnRecord')}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-1">
        <h3 className="font-medium text-foreground text-sm">
          {t('insights.beforeAfter.runsBeforeAndAfter')}
        </h3>
        <TallyComparison
          label={t('insights.beforeAfter.runsBeforeAndAfterThe')}
          oneLabel={t('insights.beforeAfter.before')}
          otherLabel={t('insights.beforeAfter.after')}
          runs={{ one: marker.before.runs, other: marker.after.runs }}
          verdicts={marker.verdicts}
        />
      </section>

      <div className="flex flex-wrap gap-2">
        <ButtonLink
          variant="outline"
          to={stationPath(slug, teamId, marker.lineId, marker.stationId)}
        >
          {t('insights.beforeAfter.openTheStation')}
        </ButtonLink>
        {named && (
          <ImproveStationLink
            slug={slug}
            teamId={teamId}
            targetStation={targetStationOf(named)}
          />
        )}
      </div>
    </div>
  );
}
