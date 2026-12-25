import { useId } from 'react';
import { useSearchParams } from 'react-router';

import { FilterMenu } from '@/components/shared/filter/FilterMenu';
import { FilterRow } from '@/components/shared/filter/FilterRow';
import { ChoiceSelect } from '@/components/shared/form/ChoiceSelect';
import { FieldInput } from '@/components/shared/form/FieldInput';
import { useLines } from '@/hooks/api/useLines';
import { t } from '@/lib/i18n';
import {
  filterOf,
  type MemoryFilter,
  narrowedBy,
  paramsOf,
  repositoriesOf,
  UNNARROWED,
  workStationsOf,
} from '@/lib/memory';

const CONTROL = 'w-32';

type MemoryFilterMenuProps = {
  teamId: string;
};

export function MemoryFilterMenu({ teamId }: MemoryFilterMenuProps) {
  const [params, setParams] = useSearchParams();
  const lines = useLines(teamId).data ?? [];
  const searchId = useId();

  const filter = filterOf(params);
  const line = lines.find((each) => each.key === filter.line);
  const repositories = repositoriesOf(line, lines);
  const show = (next: MemoryFilter) =>
    setParams(paramsOf(next), { replace: true });
  const change = (part: Partial<MemoryFilter>) => show({ ...filter, ...part });
  const search = (value: string) => {
    const words = value.trim();

    if (words !== (filter.search ?? '')) {
      change({ search: words === '' ? null : words });
    }
  };

  return (
    <FilterMenu
      label={t('memory.memoryFilterMenu.filterMemories')}
      compact
      triggerSize="regular"
      applied={narrowedBy(filter)}
      onClear={() => show(UNNARROWED)}
    >
      <FilterRow compact label={t('memory.memoryFilterMenu.line')}>
        <ChoiceSelect
          compact
          label={t('memory.memoryFilterMenu.line')}
          choices={lines.map((each) => ({ value: each.key, label: each.name }))}
          value={filter.line}
          placeholder={t('memory.memoryFilterMenu.everyLine')}
          className={CONTROL}
          onChange={(key) => change({ line: key, station: null })}
        />
      </FilterRow>

      <FilterRow compact label={t('memory.memoryFilterMenu.station')}>
        <ChoiceSelect
          compact
          label={t('memory.memoryFilterMenu.station')}
          choices={workStationsOf(line).map((each) => ({
            value: each.key,
            label: each.name,
          }))}
          value={filter.station}
          placeholder={t('memory.memoryFilterMenu.everyStation')}
          disabled={!line}
          className={CONTROL}
          onChange={(station) => change({ station })}
        />
      </FilterRow>

      <FilterRow compact label={t('memory.memoryFilterMenu.repository')}>
        <ChoiceSelect
          compact
          label={t('memory.memoryFilterMenu.repository')}
          choices={repositories.map((each) => ({ value: each, label: each }))}
          value={filter.repository}
          placeholder={t('memory.memoryFilterMenu.everyRepository')}
          className={CONTROL}
          onChange={(repository) => change({ repository })}
        />
      </FilterRow>

      <FilterRow
        compact
        label={t('memory.memoryFilterMenu.words')}
        htmlFor={searchId}
      >
        <FieldInput
          key={filter.search ?? ''}
          id={searchId}
          type="search"
          defaultValue={filter.search ?? ''}
          placeholder={t('memory.memoryFilterMenu.anyWords')}
          className={`h-7 text-xs ${CONTROL}`}
          onBlur={(event) => search(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              search(event.currentTarget.value);
            }
          }}
        />
      </FilterRow>
    </FilterMenu>
  );
}
