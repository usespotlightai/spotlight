import type { CandidateSearch } from '@replays/domain/aggregates/candidate.aggregate';
import {
  type KeptFinding,
  keptFindingOf,
} from '@replays/domain/value-objects/hiding-finding';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { StoredHidingFinding } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

interface SearchColumns {
  readonly searchId: string | null;
  readonly iteration: number | null;
  readonly hypothesis: string | null;
  readonly hiding: readonly StoredHidingFinding[];
}

const hidingOf = (
  stored: readonly StoredHidingFinding[],
): readonly KeptFinding[] =>
  stored.map((each) => {
    const kept = keptFindingOf(each);

    if (kept === null) {
      throw new InconsistentStateError(
        'candidate',
        `stores a hiding check Spotlight does not know: ${JSON.stringify(each)}`,
      );
    }

    return kept;
  });

export const candidateSearchOf = (row: SearchColumns): CandidateSearch | null =>
  row.searchId !== null && row.iteration !== null && row.hypothesis !== null
    ? {
        searchId: SearchId.of(row.searchId),
        iteration: row.iteration,
        hypothesis: Hypothesis.of(row.hypothesis),
        hiding: hidingOf(row.hiding),
      }
    : null;
