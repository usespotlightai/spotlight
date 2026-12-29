import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { TONE_FILL } from '@/components/shared/outcome-tones';
import { t } from '@/lib/i18n';
import { formatShare, type ShownDelta } from '@/lib/insights';
import { nonEmpty } from '@/lib/non-empty';
import {
  OUTCOMES_TITLE,
  type OutcomePart,
  outcomeLeadOf,
  outcomePartsOf,
  type StationTally,
} from '@/lib/station-insights';
import { cn } from '@/lib/utils';

type OutcomeKey = OutcomePart['key'] | 'merged';

type OutcomesTileProps = {
  tally: Pick<
    StationTally,
    'runs' | 'resolutions' | 'resolutionShares' | 'merged'
  >;
  ends: boolean;
  changes?: Partial<Record<OutcomeKey, ShownDelta | null>>;
};

export function OutcomesTile({ tally, ends, changes }: OutcomesTileProps) {
  const parts = outcomePartsOf(tally);
  const { lead, note } = outcomeLeadOf(ends);
  const headline = parts.find((part) => part.key === lead);
  const share = formatShare(headline?.share ?? null);
  const keyed = parts.filter(
    (part) => part.key !== lead && part.key !== 'other' && part.count > 0,
  );
  const withChange = (shown: string, key: OutcomeKey) => {
    const change = changes?.[key]?.shown;

    return nonEmpty(change) ? `${shown}, ${change}` : shown;
  };

  return (
    <InsightsTile
      label={OUTCOMES_TITLE}
      value={
        ends
          ? t('stations.outcomesTile.shareAccepted', { share })
          : t('stations.outcomesTile.shareMovedOn', { share })
      }
      detail={
        ends
          ? undefined
          : t('stations.outcomesTile.tasksMerged', {
              count: tally.merged,
            })
      }
      tooltip={{
        title: OUTCOMES_TITLE,
        rows: [
          ...parts.map((part): [string, string] => [
            part.label,
            withChange(
              t('stations.outcomesTile.totalOfRuns', {
                total: part.count,
                count: tally.runs,
              }),
              part.key,
            ),
          ]),
          [
            t('stations.outcomesTile.merged'),
            withChange(
              t('stations.outcomesTile.taskCount', { count: tally.merged }),
              'merged',
            ),
          ],
        ],
        body: note,
      }}
      visual={
        <span data-slot="outcome-parts" className="flex flex-col gap-1.5">
          <span
            aria-hidden
            className="flex h-1.5 w-full gap-px overflow-hidden rounded-full bg-muted"
          >
            {parts
              .filter((part) => part.count > 0)
              .map((part) => (
                <span
                  key={part.key}
                  className={cn('h-full', TONE_FILL[part.tone])}
                  style={{ flexGrow: part.count }}
                />
              ))}
          </span>
          {keyed.length > 0 && (
            <span className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-muted-foreground text-xs">
              {keyed.map((part) => (
                <span key={part.key} className="flex items-start gap-1">
                  <span
                    aria-hidden
                    className={cn(
                      'mt-[calc((1lh-0.375rem)/2)] size-1.5 shrink-0 rounded-full',
                      TONE_FILL[part.tone],
                    )}
                  />
                  <span className="text-foreground tabular-nums">
                    {formatShare(part.share)}
                  </span>
                  {part.label.toLowerCase()}
                </span>
              ))}
            </span>
          )}
        </span>
      }
    />
  );
}
