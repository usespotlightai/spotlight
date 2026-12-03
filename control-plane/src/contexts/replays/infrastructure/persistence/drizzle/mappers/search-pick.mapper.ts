import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import type { StoredSearchPick } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';

export const pickOf = (stored: StoredSearchPick | null): SearchPick | null =>
  stored &&
  (stored.outcome === 'picked'
    ? { outcome: 'picked', candidateId: CandidateId.of(stored.candidateId) }
    : {
        outcome: 'declined',
        reason: stored.reason,
        ...(stored.compared === undefined ? {} : { compared: stored.compared }),
      });

export const storedPick = (pick: SearchPick | null): StoredSearchPick | null =>
  pick &&
  (pick.outcome === 'picked'
    ? { outcome: 'picked', candidateId: pick.candidateId.value }
    : {
        outcome: 'declined',
        reason: pick.reason,
        ...(pick.compared === undefined ? {} : { compared: pick.compared }),
      });
