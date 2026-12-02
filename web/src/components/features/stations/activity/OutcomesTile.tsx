import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { TONE_FILL } from '@/components/shared/outcome-tones';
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

const runsOf = (count: number): string =>
  `${count} ${count === 1 ? 'run' : 'runs'}`;

const tasksOf = (count: number): string =>
  `${count} ${count === 1 ? 'task' : 'tasks'}`;

export function OutcomesTile({ tally, ends, changes }: OutcomesTileProps) {
  const parts = outcomePartsOf(tally);
  const { lead, label, note } = outcomeLeadOf(ends);
  const headline = parts.find((part) => part.key === lead);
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
      value={`${formatShare(headline?.share ?? null)} ${label}`}
      detail={ends ? undefined : `${tasksOf(tally.merged)} merged`}
      tooltip={{
        title: OUTCOMES_TITLE,
        rows: [
          ...parts.map((part): [string, string] => [
            part.label,
            withChange(`${part.count} of ${runsOf(tally.runs)}`, part.key),
          ]),
          ['Merged', withChange(tasksOf(tally.merged), 'merged')],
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
