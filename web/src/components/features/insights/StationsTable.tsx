import { useParams, useSearchParams } from 'react-router';

import { InsightsLink } from '@/components/features/insights/InsightsLink';
import { StationTrend } from '@/components/features/insights/StationTrend';
import {
  EDGE_INDENT,
  LEAD_CELL,
  ROW_DIVIDER,
  TABLE_ROW,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import type { TallyCountedResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import {
  formatStation,
  type StationNames,
  type StationReport,
  stationAnchor,
  viewOf,
} from '@/lib/insights';
import { stationActivityPath } from '@/lib/station';
import {
  cellOf,
  stationTableColumns,
  stationTableHeadings,
} from '@/lib/station-insights';
import { cn } from '@/lib/utils';

type StationsTableProps = {
  stations: readonly StationReport[];
  counted: TallyCountedResponseDto;
  names: StationNames;
};

export function StationsTable({
  stations,
  counted,
  names,
}: StationsTableProps) {
  const { slug = '', teamId = '' } = useParams();
  const [params] = useSearchParams();
  const { period } = viewOf(params);
  const columns = stationTableColumns(counted);

  return (
    <NestedTable
      label={t('insights.stationsTable.howEachStationsRunsWent')}
      headings={stationTableHeadings(counted)}
      compact
    >
      {stations.map((report) => (
        <li
          key={report.stationId}
          id={stationAnchor(report.stationId)}
          data-slot="station-report"
          className={cn(TABLE_ROW, 'scroll-mt-4', ROW_DIVIDER)}
        >
          <p className={cn(LEAD_CELL, 'items-baseline', EDGE_INDENT)}>
            <TrailLink
              to={stationActivityPath(slug, teamId, report, period)}
              className="truncate rounded-sm text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {formatStation(names, report.stationId)}
            </TrailLink>
            <span className="truncate text-muted-foreground">
              {names.get(report.stationId)?.lineName}
            </span>
          </p>
          <StationTrend report={report} />
          {columns.map((column) =>
            column.id === 'runs' || column.id === 'failed' ? (
              <NestedCell key={column.id} heading={column.label}>
                <InsightsLink
                  tab="traces"
                  filter={{
                    stationId: report.stationId,
                    ...(column.id === 'failed' && { outcome: 'failed' }),
                  }}
                  className={cn(
                    'hover:underline',
                    column.id === 'failed' && report.tally.failed > 0
                      ? 'text-destructive'
                      : 'text-foreground',
                  )}
                >
                  {column.render(report.tally)}
                </InsightsLink>
              </NestedCell>
            ) : (
              <NestedCell key={column.id} heading={column.label}>
                {cellOf(
                  column,
                  report.tally,
                  names.get(report.stationId)?.ends ?? true,
                )}
              </NestedCell>
            ),
          )}
        </li>
      ))}
    </NestedTable>
  );
}
