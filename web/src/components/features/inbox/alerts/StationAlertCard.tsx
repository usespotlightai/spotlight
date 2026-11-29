import { AlertChart } from '@/components/features/inbox/alerts/AlertChart';
import { AlertChartEmpty } from '@/components/features/inbox/alerts/AlertChartEmpty';
import { StationAlertSkeleton } from '@/components/features/inbox/alerts/StationAlertSkeleton';
import { ImproveStationLink } from '@/components/features/stations/ImproveStationLink';
import { MembersOnly } from '@/components/features/team/MembersOnly';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionLink } from '@/components/shared/DecisionLink';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { Sentence } from '@/components/shared/Sentence';
import { useLines } from '@/hooks/api/useLines';
import { useStationAlert } from '@/hooks/api/useStationAlert';
import { formatDay } from '@/lib/date-format';
import { notFound } from '@/lib/error';
import { formatStation, stationNamesOf, targetStationOf } from '@/lib/insights';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { stationPath } from '@/lib/station';
import {
  alertOnInsightsPath,
  formatFiring,
  formatLimit,
  formatResolved,
} from '@/lib/station-alert';

type StationAlertCardProps = {
  slug: string;
  teamId: string;
  alertId: string;
};

export function StationAlertCard({
  slug,
  teamId,
  alertId,
}: StationAlertCardProps) {
  const alert = useStationAlert(teamId, alertId);
  const names = stationNamesOf(useLines(teamId).data);

  if (loading(alert)) {
    return <StationAlertSkeleton />;
  }

  if (failed(alert) && notFound(alert.error)) {
    return <MembersOnly title="Only team members can see this alert" />;
  }

  if (failed(alert) || !alert.data) {
    return (
      <CouldNotLoad
        what="The alert"
        retrying={alert.isFetching}
        onRetry={() => void alert.refetch()}
        className="items-start"
      />
    );
  }

  const firing = alert.data;
  const named = names.get(firing.stationId);

  return (
    <DecisionCard data-slot="station-alert" aria-label="Station alert">
      <DecisionHeader
        title={
          <DecisionTitle
            as="h2"
            status={nonEmpty(firing.resolvedAt) ? 'approved' : 'pending'}
          >
            Alert fired at {formatStation(names, firing.stationId)}
          </DecisionTitle>
        }
      />

      <Sentence>
        {formatFiring(firing)} {formatLimit(firing)} It fired on{' '}
        {formatDay(firing.firedAt.slice(0, 10))}.
        {nonEmpty(firing.resolvedAt) &&
          ` ${formatResolved(firing, formatDay(firing.resolvedAt.slice(0, 10)))}`}
      </Sentence>

      {firing.series.length > 0 ? (
        <AlertChart alert={firing} />
      ) : (
        <AlertChartEmpty />
      )}

      <DecisionControls>
        <DecisionLink
          to={stationPath(slug, teamId, firing.lineId, firing.stationId)}
        >
          Open the station
        </DecisionLink>
        <DecisionLink to={alertOnInsightsPath(slug, teamId, firing)}>
          Open in Insights
        </DecisionLink>
        {named && (
          <ImproveStationLink
            slug={slug}
            teamId={teamId}
            variant="default"
            targetStation={targetStationOf(named)}
          />
        )}
      </DecisionControls>
    </DecisionCard>
  );
}
