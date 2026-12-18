import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { sameField } from '@replays/domain/services/field-comparison';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';

// The change a config pull request proposes: the station block it was proved on, and the one it writes.
export interface ProvedChange {
  readonly from: StationBlock;
  readonly to: StationBlock;
}

// Where the live config is on the fields a change writes: all still as the change was proved on, all as the change writes them, or some moved on from the value it was proved on. A field the change leaves alone does not count, however the live config changed it.
export type ChangeStatus =
  | { readonly kind: 'pending' }
  | { readonly kind: 'live' }
  | { readonly kind: 'drift'; readonly fields: readonly string[] };

const LOOSELY = { emptyIsUnset: true } as const;

// Null when the blocks show no field the change writes.
export const changeStatusOf = (
  change: ProvedChange,
  live: StationBlock,
): ChangeStatus | null => {
  const from = change.from.value;
  const to = change.to.value;
  const now = live.value;
  const written = [...new Set([...Object.keys(from), ...Object.keys(to)])]
    .filter((field) => !sameField(from[field], to[field], LOOSELY))
    .sort();

  if (written.length === 0) {
    return null;
  }
  if (written.every((field) => sameField(now[field], to[field], LOOSELY))) {
    return { kind: 'live' };
  }

  const fields = written.filter(
    (field) => !sameField(now[field], from[field], LOOSELY),
  );

  return fields.length === 0 ? { kind: 'pending' } : { kind: 'drift', fields };
};

// A search's pick writes its candidate over the seed the search tested it against; null once either is gone.
export const pickChangeOf = (
  search: Search,
  candidateId: CandidateId,
  found: readonly Candidate[],
): ProvedChange | null => {
  const seed = found.find((each) => each.id.equals(search.seed.candidateId));
  const candidate = found.find((each) => each.id.equals(candidateId));

  return seed && candidate ? { from: seed.block, to: candidate.block } : null;
};

// A revert writes the pick's seed back over its candidate.
export const reverseOf = (change: ProvedChange): ProvedChange => ({
  from: change.to,
  to: change.from,
});
