import { DeltaGlyph } from '@/components/features/insights/DeltaGlyph';
import { InsightsLink } from '@/components/features/insights/InsightsLink';
import {
  type InsightsColumn,
  InsightsTable,
} from '@/components/features/insights/InsightsTable';
import { SpreadShown } from '@/components/features/insights/SpreadShown';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import {
  formatCount,
  formatMedian,
  formatStation,
  formatTail,
  type StationFlow,
  type StationNames,
  shownDeltaOf,
} from '@/lib/insights';
import { stationPath } from '@/lib/station';

type StationWaitsTableProps = {
  slug: string;
  teamId: string;
  stations: readonly StationFlow[];
  names: StationNames;
};

export function StationWaitsTable({
  slug,
  teamId,
  stations,
  names,
}: StationWaitsTableProps) {
  const columns: InsightsColumn<StationFlow>[] = [
    {
      id: 'station',
      header: t('insights.stationWaitsTable.station'),
      cell: (station) => (
        <TrailLink
          to={stationPath(slug, teamId, station.lineId, station.stationId)}
          className="hover:underline"
        >
          {formatStation(names, station.stationId)}
        </TrailLink>
      ),
    },
    {
      id: 'tasks',
      header: t('insights.stationWaitsTable.tasks'),
      numeric: true,
      cell: (station) => {
        const delta = shownDeltaOf(station.tasksChange);

        return (
          <span className="inline-flex items-center gap-2">
            <InsightsLink
              tab="traces"
              filter={{ stationId: station.stationId }}
            >
              {formatCount(station.tasks)}
            </InsightsLink>
            {delta && <DeltaGlyph delta={delta} />}
          </span>
        );
      },
    },
    {
      id: 'runs',
      header: t('insights.stationWaitsTable.runs'),
      numeric: true,
      cell: (station) => formatCount(station.runs),
    },
    {
      id: 'queued',
      header: t('insights.stationWaitsTable.queued'),
      numeric: true,
      cell: (station) => (
        <SpreadShown tail={formatTail(station.queued)}>
          {formatMedian(station.queued)}
        </SpreadShown>
      ),
    },
    {
      id: 'running',
      header: t('insights.stationWaitsTable.running'),
      numeric: true,
      cell: (station) => (
        <SpreadShown tail={formatTail(station.running)}>
          {formatMedian(station.running)}
        </SpreadShown>
      ),
    },
    {
      id: 'inbox',
      header: t('insights.stationWaitsTable.inTheInbox'),
      numeric: true,
      cell: (station) => (
        <SpreadShown tail={formatTail(station.inbox)}>
          {formatMedian(station.inbox)}
        </SpreadShown>
      ),
    },
    {
      id: 'asks',
      header: t('insights.stationWaitsTable.conversations'),
      numeric: true,
      cell: (station) => formatCount(station.asks),
    },
    {
      id: 'unanswered',
      header: t('insights.stationWaitsTable.unanswered'),
      numeric: true,
      cell: (station) => formatCount(station.unanswered),
    },
  ];

  return (
    <InsightsTable
      label={t('insights.stationWaitsTable.whereTasksWaitByStation')}
      columns={columns}
      rows={stations}
      rowKey={(station) => station.stationId}
    />
  );
}
