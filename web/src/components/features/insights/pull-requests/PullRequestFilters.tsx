import { X } from 'lucide-react';

import { FilterMenu } from '@/components/shared/filter/FilterMenu';
import { FilterRow } from '@/components/shared/filter/FilterRow';
import { ChoiceSelect } from '@/components/shared/form/ChoiceSelect';
import { Tag } from '@/components/shared/Tag';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import {
  formatAuthor,
  formatPullRequestFilterValue,
  formatState,
  formatType,
  PULL_REQUEST_AUTHORS,
  PULL_REQUEST_STATES,
  PULL_REQUEST_TYPES,
  type PullRequestFilter,
  type PullRequestFilterKey,
  pullRequestFilterLabel,
  pullRequestFilterName,
  pullRequestsNarrowedBy,
} from '@/lib/insights-pull-requests';
import { nonEmpty } from '@/lib/non-empty';
import { isOneOf } from '@/lib/one-of';

const PICKED: readonly PullRequestFilterKey[] = [
  'repository',
  'author',
  'type',
  'state',
];

const CONTROL = 'w-32';

type PullRequestFiltersProps = {
  filter: PullRequestFilter;
  repositories: readonly string[];
  onChange: (filter: PullRequestFilter) => void;
};

export function PullRequestFilters({
  filter,
  repositories,
  onChange,
}: PullRequestFiltersProps) {
  const change = (key: PullRequestFilterKey, value: string | null) =>
    onChange({ ...filter, [key]: value ?? undefined });

  const oneRepository =
    !nonEmpty(filter.repository) || repositories.includes(filter.repository);
  const others = pullRequestsNarrowedBy(filter).filter(
    (key) => !PICKED.includes(key) || (key === 'repository' && !oneRepository),
  );

  const picked = PICKED.filter(
    (key) => nonEmpty(filter[key]) && (key !== 'repository' || oneRepository),
  );

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {others.map((key) => (
        <Tag key={key} className="text-foreground">
          <span className="text-muted-foreground">
            {pullRequestFilterLabel(key)}
          </span>
          {key === 'week'
            ? formatDay(filter.week ?? '')
            : formatPullRequestFilterValue(key, filter[key] ?? '')}
          <button
            type="button"
            aria-label={t('insights.pullRequestFilters.stopNarrowingBy', {
              filter: pullRequestFilterName(key),
            })}
            onClick={() => change(key, null)}
            className="-mr-1 rounded-full p-0.5 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <X aria-hidden className="size-3" />
          </button>
        </Tag>
      ))}

      <FilterMenu
        label={t('insights.pullRequestFilters.filterThePullRequests')}
        compact
        applied={picked.length}
        onClear={() =>
          onChange(
            Object.fromEntries(
              Object.entries(filter).filter(([key]) => !isOneOf(picked, key)),
            ),
          )
        }
      >
        {oneRepository && (
          <FilterRow
            compact
            label={t('insights.pullRequestFilters.repository')}
          >
            <ChoiceSelect
              compact
              label={t('insights.pullRequestFilters.repository')}
              choices={repositories.map((repository) => ({
                value: repository,
                label: repository,
              }))}
              value={filter.repository ?? null}
              placeholder={t('insights.pullRequestFilters.everyRepository')}
              className={CONTROL}
              onChange={(repository) => change('repository', repository)}
            />
          </FilterRow>
        )}
        <FilterRow compact label={t('insights.pullRequestFilters.writtenBy')}>
          <ChoiceSelect
            compact
            label={t('insights.pullRequestFilters.writtenBy')}
            choices={PULL_REQUEST_AUTHORS.map((author) => ({
              value: author,
              label: formatAuthor(author),
            }))}
            value={filter.author ?? null}
            placeholder={t('insights.pullRequestFilters.anyone')}
            className={CONTROL}
            onChange={(author) => change('author', author)}
          />
        </FilterRow>
        <FilterRow compact label={t('insights.pullRequestFilters.type')}>
          <ChoiceSelect
            compact
            label={t('insights.pullRequestFilters.type')}
            choices={PULL_REQUEST_TYPES.map((type) => ({
              value: type,
              label: formatType(type),
            }))}
            value={filter.type ?? null}
            placeholder={t('insights.pullRequestFilters.everyType')}
            className={CONTROL}
            onChange={(type) => change('type', type)}
          />
        </FilterRow>
        <FilterRow compact label={t('insights.pullRequestFilters.state')}>
          <ChoiceSelect
            compact
            label={t('insights.pullRequestFilters.state')}
            choices={PULL_REQUEST_STATES.map((state) => ({
              value: state,
              label: formatState(state),
            }))}
            value={filter.state ?? null}
            placeholder={t('insights.pullRequestFilters.everyState')}
            className={CONTROL}
            onChange={(state) => change('state', state)}
          />
        </FilterRow>
      </FilterMenu>
    </div>
  );
}
