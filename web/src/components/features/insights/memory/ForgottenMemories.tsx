import { InsightsCard } from '@/components/features/insights/InsightsCard';
import {
  EDGE_INDENT,
  ROW_DIVIDER,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { formatDay } from '@/lib/date-format';
import {
  FORGOTTEN_HEADINGS,
  FORGOTTEN_NOTE,
  type ForgottenMemory,
} from '@/lib/insights-memory';
import { cn } from '@/lib/utils';

type ForgottenMemoriesProps = {
  forgotten: readonly ForgottenMemory[];
};

export function ForgottenMemories({ forgotten }: ForgottenMemoriesProps) {
  return (
    <InsightsCard
      flat
      tableOnly={forgotten.length > 0}
      title="Forgotten"
      description={FORGOTTEN_NOTE}
    >
      {forgotten.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No memory forgotten in this period.
        </p>
      ) : (
        <NestedTable label="Memories forgotten" headings={FORGOTTEN_HEADINGS}>
          {forgotten.map((memory) => (
            <li
              key={memory.revisionId}
              data-slot="forgotten-memory"
              className={cn(
                'col-span-full grid grid-cols-2 items-baseline gap-x-6 gap-y-2 py-2 pr-2 @4xl:grid-cols-subgrid',
                ROW_DIVIDER,
              )}
            >
              <p
                className={cn(
                  'col-span-full flex min-w-0 items-baseline gap-2 @4xl:col-span-1',
                  EDGE_INDENT,
                )}
              >
                <span className="shrink-0 text-muted-foreground">
                  {memory.key}
                </span>
                <span className="min-w-0 text-foreground">{memory.body}</span>
              </p>
              <NestedCell heading="Reason" numeric={false} strong>
                {memory.reason}
              </NestedCell>
              <NestedCell heading="Date">
                {formatDay(memory.at.slice(0, 10))}
              </NestedCell>
            </li>
          ))}
        </NestedTable>
      )}
    </InsightsCard>
  );
}
