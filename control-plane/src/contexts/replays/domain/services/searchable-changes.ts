import { sameField } from '@replays/domain/services/field-comparison';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import {
  changeableFields,
  type SearchableField,
} from '@shared-kernel/domain/value-objects/searchable-field';

export const unsearchableChanges = (
  seed: StationBlock,
  candidate: StationBlock,
  keep: readonly SearchableField[],
): readonly ConfigurationProblem[] => {
  const was = seed.value;
  const now = candidate.value;
  const changeable = changeableFields(keep);
  const searchable = new Set<string>(changeable);
  const kept = new Set<string>(keep);

  return [...new Set([...Object.keys(was), ...Object.keys(now)])]
    .filter(
      (field) => !searchable.has(field) && !sameField(was[field], now[field]),
    )
    .sort()
    .map((field) =>
      ConfigurationProblem.of({
        path: '',
        at: FieldPath.of(['station', field]),
        reason: `${kept.has(field) ? `This search keeps the station’s ${field}, as its search settings say. It` : 'A search'} may change only the station’s ${changeable.join(', ')}; keep ${field} as the search’s starting config has it`,
      }),
    );
};
