import { InsightsCard } from '@/components/features/insights/InsightsCard';
import {
  EDGE_INDENT,
  ROW_DIVIDER,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import {
  causeOf,
  type CorrectionPattern,
  correctionPatternPath,
  NO_PATTERNS,
  PATTERN_HEADINGS,
  PATTERNS_NOTE,
  seenOf,
  stateOf,
  waitsForTeam,
} from '@/lib/maintenance';
import { cn } from '@/lib/utils';

type PatternTableProps = {
  slug: string;
  teamId: string;
  patterns: readonly CorrectionPattern[];
};

export function PatternTable({ slug, teamId, patterns }: PatternTableProps) {
  return (
    <InsightsCard
      flat
      tableOnly={patterns.length > 0}
      title="Patterns"
      description={PATTERNS_NOTE}
    >
      {patterns.length === 0 ? (
        <p className="text-muted-foreground text-sm">{NO_PATTERNS}</p>
      ) : (
        <NestedTable label="Correction patterns" headings={PATTERN_HEADINGS}>
          {patterns.map((pattern) => (
            <li
              key={pattern.id}
              data-slot="correction-pattern"
              className={cn(
                'col-span-full grid grid-cols-2 items-baseline gap-x-6 gap-y-2 py-2 pr-2 @4xl:grid-cols-subgrid',
                ROW_DIVIDER,
              )}
            >
              <p
                className={cn(
                  'col-span-full min-w-0 @4xl:col-span-1',
                  EDGE_INDENT,
                )}
              >
                <TrailLink
                  to={correctionPatternPath(
                    slug,
                    teamId,
                    pattern.lineId,
                    pattern.id,
                  )}
                  className="text-foreground underline-offset-2 hover:underline"
                >
                  {pattern.summary}
                </TrailLink>
              </p>
              <NestedCell heading="Seen" numeric={false}>
                {seenOf(pattern)}
              </NestedCell>
              <NestedCell heading="Cause" numeric={false}>
                {causeOf(pattern)}
              </NestedCell>
              <NestedCell
                heading="State"
                numeric={false}
                strong={waitsForTeam(pattern)}
              >
                {stateOf(pattern)}
              </NestedCell>
            </li>
          ))}
        </NestedTable>
      )}
    </InsightsCard>
  );
}
