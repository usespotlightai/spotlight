import { Navigate, useParams } from 'react-router';

import { StationBody } from '@/components/features/stations/StationBody';
import { StationHeading } from '@/components/features/stations/StationHeading';
import { StationPane } from '@/components/features/stations/StationPane';
import { StationSkeleton } from '@/components/features/stations/StationSkeleton';
import { StationTabSkeleton } from '@/components/features/stations/StationTabSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PageNotice } from '@/components/shared/PageNotice';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { useStation } from '@/hooks/api/useStation';
import { useScrollToHash } from '@/hooks/useScrollToHash';
import { useStationTabLoading } from '@/hooks/useStationTabLoading';
import { useStationTrail } from '@/hooks/useStationTrail';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { DEFAULT_STATION_TAB, stationPath, stationTab } from '@/lib/station';
import { TrailContext, useTrail } from '@/lib/trail';

function defaultTabPathOf(params: {
  slug: string | undefined;
  teamId: string | undefined;
  lineId: string | undefined;
  stationId: string | undefined;
}): string | null {
  const { slug, teamId, lineId, stationId } = params;

  return nonEmpty(slug) &&
    nonEmpty(teamId) &&
    nonEmpty(lineId) &&
    nonEmpty(stationId)
    ? stationPath(slug, teamId, lineId, stationId)
    : null;
}

export function Station() {
  const { slug, teamId, lineId, stationId, tab: shown } = useParams();
  const tab = stationTab(shown);
  const { lines, line, station } = useStation(teamId, lineId, stationId);
  const tabLoading = useStationTabLoading(tab, { teamId, lineId, stationId });
  const crumbs = useStationTrail({ slug, teamId, lineId, stationId }).slice(
    0,
    -1,
  );
  const { trail, forward } = useTrail(
    station ? [...crumbs, { label: station.name }] : crumbs,
  );

  useScrollToHash(Boolean(station) && !tabLoading);

  const unknownTabTarget = tab
    ? null
    : defaultTabPathOf({ slug, teamId, lineId, stationId });

  if (unknownTabTarget !== null) {
    return <Navigate to={unknownTabTarget} replace />;
  }

  if (loading(lines)) {
    return <StationSkeleton tab={tab ?? DEFAULT_STATION_TAB} />;
  }

  if (failed(lines)) {
    return (
      <PageNotice>
        <CouldNotLoad
          what={t('pages.station.loadErrorSubject')}
          retrying={lines.isFetching}
          onRetry={() => void lines.refetch()}
        />
      </PageNotice>
    );
  }

  if (!line || !station || !nonEmpty(slug) || !nonEmpty(teamId) || !tab) {
    return (
      <PageNotice title={t('pages.station.notFoundTitle')}>
        <p className="text-muted-foreground text-sm">
          {t('pages.station.notFoundDescription')}
        </p>
      </PageNotice>
    );
  }

  return (
    <TrailContext value={forward}>
      <PageHeader
        title={<Breadcrumbs segments={trail} />}
        bordered={false}
        heading={false}
      />

      <StationPane
        heading={
          <StationHeading
            slug={slug}
            teamId={teamId}
            line={line}
            station={station}
            tab={tab}
          />
        }
      >
        {tabLoading && station.kind === 'work' ? (
          <StationTabSkeleton tab={tab} line={line} station={station} />
        ) : (
          <StationBody
            slug={slug}
            teamId={teamId}
            line={line}
            station={station}
            tab={tab}
          />
        )}
      </StationPane>
    </TrailContext>
  );
}
