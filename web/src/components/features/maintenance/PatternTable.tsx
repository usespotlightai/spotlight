import { InsightsCard } from '@/components/features/insights/InsightsCard';
import {
  EDGE_INDENT,
  ROW_DIVIDER,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useSelectedPattern } from '@/hooks/useSelectedPattern';
import { t } from '@/lib/i18n';
import {
  causeOf,
  foundByOf,
  linkedLineOf,
  type Pattern,
  NO_PATTERNS,
  PATTERN_HEADINGS,
  PATTERNS_NOTE,
  patternRowsOf,
  seenOf,
  stateOf,
  waitsForTeam,
} from '@/lib/maintenance';
import { cn } from '@/lib/utils';

type PatternTableProps = {
  slug: string;
  teamId: string;
  patterns: readonly Pattern[];
};

export function PatternTable({ slug, teamId, patterns }: PatternTableProps) {
  const { selected, pathOf } = useSelectedPattern(slug, teamId);

  return (
    <InsightsCard
      flat
      tableOnly={patterns.length > 0}
      title={t('maintenance.patternTable.patterns')}
      description={PATTERNS_NOTE}
    >
      {patterns.length === 0 ? (
        <p className="text-muted-foreground text-sm">{NO_PATTERNS}</p>
      ) : (
        <NestedTable
          label={t('maintenance.patternTable.patterns')}
          headings={PATTERN_HEADINGS}
        >
          {patternRowsOf(patterns).map(({ pattern, linked }) => {
            const current = pattern.id === selected;

            return (
              <li
                key={pattern.id}
                data-slot="pattern"
                data-linked={linked !== null ? 'true' : undefined}
                className={cn(
                  'col-span-full grid grid-cols-2 items-baseline gap-x-6 gap-y-2 py-2 pr-2 @4xl:grid-cols-subgrid',
                  linked === null && ROW_DIVIDER,
                  current && 'bg-selected',
                )}
              >
                <div
                  className={cn(
                    'col-span-full min-w-0 @4xl:col-span-1',
                    EDGE_INDENT,
                    linked !== null && 'border-border border-l-2 pl-3',
                  )}
                >
                  <TrailLink
                    to={pathOf(pattern.id)}
                    aria-current={current ? 'true' : undefined}
                    className="text-foreground underline-offset-2 hover:underline"
                  >
                    {pattern.summary}
                  </TrailLink>
                  {linked !== null && (
                    <p className="mt-0.5 text-muted-foreground text-xs">
                      {linkedLineOf(linked)}
                    </p>
                  )}
                </div>
                <NestedCell
                  heading={t('maintenance.patternTable.seen')}
                  numeric={false}
                >
                  {seenOf(pattern)}
                </NestedCell>
                <NestedCell
                  heading={t('maintenance.patternTable.foundBy')}
                  numeric={false}
                >
                  {foundByOf(pattern)}
                </NestedCell>
                <NestedCell
                  heading={t('maintenance.patternTable.cause')}
                  numeric={false}
                >
                  {causeOf(pattern)}
                </NestedCell>
                <NestedCell
                  heading={t('maintenance.patternTable.state')}
                  numeric={false}
                  strong={waitsForTeam(pattern)}
                >
                  {stateOf(pattern)}
                </NestedCell>
              </li>
            );
          })}
        </NestedTable>
      )}
    </InsightsCard>
  );
}
