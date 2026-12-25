import { InsightsLink } from '@/components/features/insights/InsightsLink';
import {
  EDGE_INDENT,
  LEAD_CELL,
  ROW_DIVIDER,
  TABLE_ROW,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import {
  dayOf,
  formatCount,
  type InsightsPeople,
  PEOPLE_HEADINGS,
} from '@/lib/insights';
import { since } from '@/lib/since';
import { cn } from '@/lib/utils';

type PersonUse = InsightsPeople['adoption']['people'][number];

export function PeopleTable({ people }: { people: readonly PersonUse[] }) {
  return (
    <NestedTable
      label={t('insights.peopleTable.whatEachPersonDid')}
      headings={PEOPLE_HEADINGS}
      compact
    >
      {people.map((person) => (
        <li
          key={person.personId}
          data-slot="person-use"
          className={cn(TABLE_ROW, ROW_DIVIDER)}
        >
          <span className={cn(LEAD_CELL, EDGE_INDENT)}>
            <WithTooltip
              tooltip={t('insights.peopleTable.firstSeen', {
                day: formatDay(dayOf(person.firstSeenAt)),
              })}
            >
              <InsightsLink
                tab="traces"
                filter={{ personId: person.personId }}
                className="truncate text-foreground"
              >
                {person.name ?? t('insights.peopleTable.aFormerMember')}
              </InsightsLink>
            </WithTooltip>
            {person.isNew && (
              <span className="shrink-0 rounded-full bg-muted px-1.5 text-muted-foreground text-xs">
                {t('insights.peopleTable.new')}
              </span>
            )}
          </span>
          <NestedCell heading={t('insights.peopleTable.actions')}>
            <span className="text-foreground">
              {formatCount(person.actions)}
            </span>
          </NestedCell>
          <NestedCell heading={t('insights.peopleTable.tasksOpened')}>
            <span className="text-foreground">
              {formatCount(person.tasksOpened)}
            </span>
          </NestedCell>
          <NestedCell heading={t('insights.peopleTable.chats')}>
            <span className="text-foreground">{formatCount(person.chats)}</span>
          </NestedCell>
          <NestedCell heading={t('insights.peopleTable.lastActive')}>
            {since(person.lastActiveAt)}
          </NestedCell>
        </li>
      ))}
    </NestedTable>
  );
}
