import { AlertChart } from '@/components/features/inbox/alerts/AlertChart';
import { AlertChartEmpty } from '@/components/features/inbox/alerts/AlertChartEmpty';
import { StationAlertSkeleton } from '@/components/features/inbox/alerts/StationAlertSkeleton';
import { ImproveStationLink } from '@/components/features/stations/ImproveStationLink';
import { MembersOnly } from '@/components/features/team/MembersOnly';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { ButtonLink } from '@/components/ui/button-link';
import { useLines } from '@/hooks/api/useLines';
import { useStationAlert } from '@/hooks/api/useStationAlert';
import { formatDay } from '@/lib/date-format';
import { notFound } from '@/lib/error';
import { t } from '@/lib/i18n';
import { openedAt } from '@/lib/inbox';
import { formatStation, stationNamesOf, targetStationOf } from '@/lib/insights';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { alertFacts, alertOnInsightsPath } from '@/lib/station-alert';

type StationAlertProps = {
  slug: string;
  teamId: string;
  alertId: string;
  standalone?: boolean;
};

export function StationAlert({
  slug,
  teamId,
  alertId,
  standalone = false,
}: StationAlertProps) {
  const alert = useStationAlert(teamId, alertId);
  const names = stationNamesOf(useLines(teamId).data);

  if (loading(alert)) {
    return <StationAlertSkeleton standalone={standalone} />;
  }

  if (failed(alert) && notFound(alert.error)) {
    return (
      <MembersOnly title={t('inbox.stationAlert.onlyTeamMembersCanSee')} />
    );
  }

  if (failed(alert) || !alert.data) {
    return (
      <CouldNotLoad
        what={t('inbox.stationAlert.theAlert')}
        retrying={alert.isFetching}
        onRetry={() => void alert.refetch()}
        className="items-start"
      />
    );
  }

  const firing = alert.data;
  const named = names.get(firing.stationId);
  const resolved = nonEmpty(firing.resolvedAt);
  const RunsHeading = standalone ? 'h2' : 'h4';
  const charted = firing.series.some((point) => point.value !== null);
  const title = t('inbox.stationAlert.alertFiredAtNames', {
    station: formatStation(names, firing.stationId),
  });
  const facts = alertFacts(firing, {
    fired: formatDay(firing.firedAt.slice(0, 10)),
    resolved: nonEmpty(firing.resolvedAt)
      ? formatDay(firing.resolvedAt.slice(0, 10))
      : null,
  });

  return (
    <article
      data-slot="station-alert"
      aria-labelledby={`alert-${firing.alertId}`}
      className="flex flex-col gap-5"
    >
      {standalone ? (
        <header className="flex flex-col gap-3">
          <p className="text-center text-muted-foreground text-xs">
            <time dateTime={firing.firedAt}>{openedAt(firing.firedAt)}</time>
          </p>
          <h1
            id={`alert-${firing.alertId}`}
            className="font-medium text-base text-foreground"
          >
            {title}
          </h1>
        </header>
      ) : (
        <h3
          id={`alert-${firing.alertId}`}
          className="font-medium text-base text-foreground"
        >
          {title}
        </h3>
      )}

      <dl data-slot="alert-facts">
        {facts.map(([label, value]) => (
          <FactRow key={label} wide>
            <dt className={FACT_LABEL}>{label}</dt>
            <dd className={FACT_VALUE}>{value}</dd>
          </FactRow>
        ))}
      </dl>

      <section
        aria-labelledby={`alert-${firing.alertId}-runs`}
        className="flex flex-col gap-2"
      >
        <RunsHeading
          id={`alert-${firing.alertId}-runs`}
          className="font-medium text-foreground text-sm"
        >
          {t('inbox.stationAlert.recentRuns')}
        </RunsHeading>
        {charted ? (
          <AlertChart alert={firing} />
        ) : (
          <AlertChartEmpty deleted={firing.series.length === 0} />
        )}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        {!resolved && named && (
          <ImproveStationLink
            slug={slug}
            teamId={teamId}
            variant="default"
            targetStation={targetStationOf(named)}
          />
        )}
        <ButtonLink
          variant={!resolved && named ? 'outline' : 'default'}
          to={alertOnInsightsPath(slug, teamId, firing)}
        >
          {t('inbox.stationAlert.openInInsights')}
        </ButtonLink>
      </div>
    </article>
  );
}
