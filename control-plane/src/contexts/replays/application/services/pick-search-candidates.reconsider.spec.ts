import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import {
  CLOCK,
  IDS,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { signTestOf } from '@replays/domain/services/sign-test';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { PatternFailureKind } from '@replays/domain/value-objects/pattern-aim.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const declinedAs = (id: string, failureKind: PatternFailureKind) =>
  partial<Search>({
    id: SearchId.of(id),
    aim: partial<NonNullable<Search['aim']>>({ failureKind }),
    pick: {
      outcome: 'declined',
      reason: 'pattern-not-proven',
      proofs: [
        {
          candidateId: CandidateId.of('candidate_fix'),
          pattern: {
            ...signTestOf({ wins: 2, losses: 0, ties: 1 }, 1),
            searchedDrop: 1,
            heldOutDrop: 1,
            fitted: false,
          },
          control: partial({}),
        },
      ],
    },
  });

describe('looking again at declines from before gate (a) told an undecided gate apart', () => {
  it('leaves a station-wide pattern’s decline alone, as it gated on its held-out tasks by design (DOP-52)', async () => {
    const looked: string[] = [];
    const pick = new PickSearchCandidates(
      partial<SearchRepository>({
        unprovenDeclines: async () => [
          declinedAs('search_wide', 'station-wide'),
          declinedAs('search_old', 'task-bound'),
        ],
        repickCandidates: async () => [],
        find: async (id: SearchId) => {
          looked.push(id.value);
          return null;
        },
      }),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      IDS,
      CLOCK,
      TRANSACTION,
      partial<LoggerPort>({}),
    );

    await pick.reconsiderNow();

    expect(looked).toEqual(['search_old']);
  });
});
