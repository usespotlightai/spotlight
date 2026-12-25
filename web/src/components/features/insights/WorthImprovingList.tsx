import { Fragment } from 'react';

import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsLink } from '@/components/features/insights/InsightsLink';
import { SignalRow } from '@/components/features/insights/SignalRow';
import { ImproveStationLink } from '@/components/features/stations/ImproveStationLink';
import { HealthyLine } from '@/components/shared/HealthyLine';
import { CollapsibleRows } from '@/components/shared/nested-table/CollapsibleRows';
import {
  OUTER_GUIDE,
  OUTER_INDENT,
} from '@/components/shared/nested-table/nested-rows';
import { NestedGroupRow } from '@/components/shared/nested-table/NestedGroupRow';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useCollapsibles } from '@/hooks/useCollapsibles';
import { t } from '@/lib/i18n';
import {
  formatStation,
  type LeftOutRuns,
  leftOutNote,
  runsCounted,
  STATIONS_WORTH_IMPROVING_HEADINGS,
  STATIONS_WORTH_IMPROVING_NOTE,
  type StationNames,
  targetStationOf,
  timedOutNote,
  type WorthImproving,
} from '@/lib/insights';
import { stationPath } from '@/lib/station';
import { cn } from '@/lib/utils';

type WorthImprovingListProps = {
  slug: string;
  teamId: string;
  stations: readonly WorthImproving[];
  leftOut: readonly LeftOutRuns[];
  names: StationNames;
};

export function WorthImprovingList({
  slug,
  teamId,
  stations,
  leftOut,
  names,
}: WorthImprovingListProps) {
  const collapsibles = useCollapsibles();
  const notCounted = leftOutNote(leftOut);

  return (
    <InsightsCard
      flat
      title={t('insights.worthImprovingList.stationsWorthImproving')}
      description={STATIONS_WORTH_IMPROVING_NOTE}
    >
      {notCounted !== null && (
        <p data-slot="left-out" className="pb-2 text-muted-foreground text-xs">
          {notCounted}
        </p>
      )}
      {stations.length === 0 ? (
        <HealthyLine
          title={t('insights.worthImprovingList.allStationsAreHealthy')}
        >
          {t('insights.worthImprovingList.noIssuesInThisPeriod')}
        </HealthyLine>
      ) : (
        <NestedTable
          label={t('insights.worthImprovingList.stationsWorthImproving')}
          headings={STATIONS_WORTH_IMPROVING_HEADINGS}
          trailing
        >
          {stations.map((station) => {
            const named = names.get(station.stationId);
            const name = formatStation(names, station.stationId);
            const timedOut = timedOutNote(station.timedOut);
            const open = collapsibles.isOpen(station.stationId);

            return (
              <Fragment key={station.stationId}>
                <NestedGroupRow
                  label={name}
                  open={open}
                  depth={0}
                  onToggle={() => collapsibles.toggle(station.stationId)}
                  spans="@4xl:col-span-6"
                  cells={
                    named ? (
                      <ImproveStationLink
                        slug={slug}
                        teamId={teamId}
                        targetStation={targetStationOf(named)}
                        className="justify-self-start @4xl:justify-self-end"
                      />
                    ) : (
                      <span aria-hidden />
                    )
                  }
                >
                  <span
                    data-slot="worth-improving"
                    className="flex min-w-0 items-baseline gap-2"
                  >
                    <TrailLink
                      to={stationPath(
                        slug,
                        teamId,
                        station.lineId,
                        station.stationId,
                      )}
                      className="truncate font-medium text-foreground hover:underline"
                    >
                      {name}
                    </TrailLink>
                    {named && (
                      <span className="text-muted-foreground">
                        {named.lineName}
                      </span>
                    )}
                    <InsightsLink
                      tab="traces"
                      filter={{ stationId: station.stationId }}
                      className="whitespace-nowrap text-muted-foreground hover:text-foreground"
                    >
                      {runsCounted(station.runs)}
                    </InsightsLink>
                  </span>
                </NestedGroupRow>
                <CollapsibleRows
                  open={open}
                  label={t('insights.worthImprovingList.signalsForName', {
                    name,
                  })}
                >
                  {station.signals.map((reading) => (
                    <SignalRow key={reading.signal} reading={reading} />
                  ))}
                  {timedOut !== null && (
                    <li
                      data-slot="timed-out"
                      className={cn(
                        'relative col-span-full py-2 pr-2 text-muted-foreground text-xs',
                        OUTER_GUIDE,
                        OUTER_INDENT,
                      )}
                    >
                      {timedOut}
                    </li>
                  )}
                  {station.mixedCurrencies && (
                    <li
                      className={cn(
                        'relative col-span-full py-2 pr-2 text-muted-foreground text-xs',
                        OUTER_GUIDE,
                        OUTER_INDENT,
                      )}
                    >
                      {t(
                        'insights.worthImprovingList.costIsntComparedPricesAre',
                      )}
                    </li>
                  )}
                </CollapsibleRows>
              </Fragment>
            );
          })}
        </NestedTable>
      )}
    </InsightsCard>
  );
}
