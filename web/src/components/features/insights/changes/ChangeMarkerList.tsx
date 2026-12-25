import { useMemo } from 'react';

import { ChangeMarkerRow } from '@/components/features/insights/changes/ChangeMarkerRow';
import { JudgeChangeRow } from '@/components/features/insights/changes/JudgeChangeRow';
import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { useBeforeAfterShown } from '@/lib/before-after-panel';
import { t } from '@/lib/i18n';
import type { StationNames } from '@/lib/insights';
import {
  CHANGE_HEADINGS,
  CHANGES_NOTE,
  changeKey,
  changeRowsOf,
  type InsightsChanges,
  judgeChangeKey,
} from '@/lib/insights-changes';

type ChangeMarkerListProps = {
  slug: string;
  teamId: string;
  changes: InsightsChanges;
  names: StationNames;
};

export function ChangeMarkerList({
  slug,
  teamId,
  changes,
  names,
}: ChangeMarkerListProps) {
  const shown = useBeforeAfterShown();
  const shownKey = shown && changeKey(shown);
  const latestFirst = useMemo(() => changeRowsOf(changes), [changes]);

  return (
    <InsightsCard
      flat
      title={t('insights.changeMarkerList.changesThisPeriod')}
      description={CHANGES_NOTE}
    >
      {latestFirst.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t('insights.changeMarkerList.noStationChangedItsConfig')}
        </p>
      ) : (
        <NestedTable
          label={t('insights.changeMarkerList.configChanges')}
          headings={CHANGE_HEADINGS}
          compact
        >
          {latestFirst.map((row) =>
            row.kind === 'agent' ? (
              <ChangeMarkerRow
                key={changeKey(row.marker)}
                slug={slug}
                teamId={teamId}
                marker={row.marker}
                names={names}
                shown={changeKey(row.marker) === shownKey}
              />
            ) : (
              <JudgeChangeRow
                key={judgeChangeKey(row.change)}
                slug={slug}
                teamId={teamId}
                change={row.change}
                names={names}
              />
            ),
          )}
        </NestedTable>
      )}
    </InsightsCard>
  );
}
