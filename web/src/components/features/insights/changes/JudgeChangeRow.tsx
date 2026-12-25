import { memo } from 'react';

import { InsightsLink } from '@/components/features/insights/InsightsLink';
import {
  EDGE_INDENT,
  LEAD_CELL,
  ROW_DIVIDER,
  TABLE_ROW,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { formatStation, type StationNames } from '@/lib/insights';
import { formatJudgeReading, type JudgeChange } from '@/lib/insights-changes';
import { linePath } from '@/lib/team';
import { cn } from '@/lib/utils';

const LINK_TOUCH_TARGET = 'pointer-coarse:-my-2 pointer-coarse:py-2';

type JudgeChangeRowProps = {
  slug: string;
  teamId: string;
  change: JudgeChange;
  names: StationNames;
};

/** A change to a station's judge alone: it scores replays, not live runs, so its re-judging is its result; a draft a person took has none. */
export const JudgeChangeRow = memo(function JudgeChangeRow({
  slug,
  teamId,
  change,
  names,
}: JudgeChangeRowProps) {
  return (
    <li data-slot="judge-change" className={cn(TABLE_ROW, ROW_DIVIDER)}>
      <div className={cn(LEAD_CELL, EDGE_INDENT, 'tabular-nums')}>
        {formatDay(change.appliedAt.slice(0, 10))}
      </div>

      <TrailLink
        to={linePath(slug, teamId, change.lineId)}
        className={cn(
          'min-w-0 truncate text-muted-foreground hover:text-foreground hover:underline',
          LINK_TOUCH_TARGET,
        )}
      >
        {names.get(change.stationId)?.lineName ??
          t('insights.judgeChangeRow.removedLine')}
      </TrailLink>

      <InsightsLink
        tab="stations"
        filter={{ stationId: change.stationId }}
        className={cn(
          'min-w-0 truncate text-foreground hover:underline',
          LINK_TOUCH_TARGET,
        )}
      >
        {formatStation(names, change.stationId)}
      </InsightsLink>

      <div className="col-span-full min-w-0 @4xl:col-span-1 @lg:group-data-compact/nested:col-span-1">
        {change.proven ? (
          <>
            <p className="text-foreground">
              {t('insights.judgeChangeRow.judgeClaimsReJudgedBefore')}
            </p>
            <ul className="text-muted-foreground text-xs tabular-nums">
              {change.readings.map((reading) => (
                <li key={reading.side}>{formatJudgeReading(reading)}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-foreground">
            {t('insights.judgeChangeRow.judgeClaimsSpotlightDraftedNot')}
          </p>
        )}
      </div>

      <NestedCell heading={t('insights.judgeChangeRow.runsBefore')}>
        –
      </NestedCell>
      <NestedCell heading={t('insights.judgeChangeRow.runsAfter')}>
        –
      </NestedCell>
    </li>
  );
});
