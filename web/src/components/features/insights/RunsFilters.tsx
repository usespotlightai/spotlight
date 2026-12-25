import { X } from 'lucide-react';

import { ChoiceSelect } from '@/components/shared/form/ChoiceSelect';
import { Tag } from '@/components/shared/Tag';
import type { LineResponseDto } from '@/lib/api';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import {
  filterLabel,
  filterName,
  formatFilterValue,
  formatPerson,
  narrowedBy,
  type PersonName,
  RUN_ENDINGS,
  type RunFilter,
  type RunFilterKey,
  type StationNames,
} from '@/lib/insights';
import { formatEnding } from '@/lib/station-insights';

const PICKED: readonly RunFilterKey[] = ['stationId', 'outcome'];

type RunsFiltersProps = {
  filter: RunFilter;
  names: StationNames;
  lines: readonly LineResponseDto[];
  people: readonly PersonName[];
  onChange: (filter: RunFilter) => void;
};

export function RunsFilters({
  filter,
  names,
  lines,
  people,
  onChange,
}: RunsFiltersProps) {
  const change = (key: RunFilterKey, value: string | null) =>
    onChange({ ...filter, [key]: value ?? undefined });

  const formatValue = (key: RunFilterKey, value: string): string => {
    // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- the shared formatter handles every other key
    switch (key) {
      case 'personId':
        return formatPerson(people, value);
      case 'day':
      case 'week':
        return formatDay(value);
      case 'lineId':
        return lines.find((line) => line.id === value)?.name ?? value;
      default:
        return formatFilterValue(key, value);
    }
  };

  const others = narrowedBy(filter).filter((key) => !PICKED.includes(key));

  return (
    <fieldset
      aria-label={t('insights.runsFilters.narrowTheRuns')}
      className="m-0 flex flex-wrap items-center gap-2 border-0 p-0"
    >
      <ChoiceSelect
        toolbar
        label={t('insights.runsFilters.station')}
        choices={[...names.values()]
          .filter((station) => station.kind === 'work')
          .map((station) => ({
            value: station.stationId,
            label: station.stationName,
          }))}
        value={filter.stationId ?? null}
        placeholder={t('insights.runsFilters.everyStation')}
        onChange={(stationId) => change('stationId', stationId)}
      />
      <ChoiceSelect
        toolbar
        label={t('insights.runsFilters.outcome')}
        choices={RUN_ENDINGS.map((ending) => ({
          value: ending,
          label: formatEnding(ending),
        }))}
        value={filter.outcome ?? null}
        placeholder={t('insights.runsFilters.everyOutcome')}
        onChange={(outcome) => change('outcome', outcome)}
      />

      {others.map((key) => (
        <Tag key={key} className="text-foreground">
          <span className="text-muted-foreground">{filterLabel(key)}</span>
          {formatValue(key, filter[key] ?? '')}
          <button
            type="button"
            aria-label={t('insights.runsFilters.stopNarrowingBy', {
              filter: filterName(key),
            })}
            onClick={() => change(key, null)}
            className="-mr-1 rounded-full p-0.5 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <X aria-hidden className="size-3" />
          </button>
        </Tag>
      ))}
    </fieldset>
  );
}
