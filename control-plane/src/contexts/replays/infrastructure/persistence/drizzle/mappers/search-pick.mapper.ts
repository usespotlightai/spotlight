import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import type {
  StoredCandidateProof,
  StoredSearchPick,
} from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';

const proofsOf = (
  stored: readonly StoredCandidateProof[] | undefined,
): { proofs?: readonly CandidateProof[] } =>
  stored === undefined
    ? {}
    : {
        proofs: stored.map((each) => ({
          ...each,
          candidateId: CandidateId.of(each.candidateId),
        })),
      };

const storedProofsOf = (
  proofs: readonly CandidateProof[] | undefined,
): { proofs?: readonly StoredCandidateProof[] } =>
  proofs === undefined
    ? {}
    : {
        proofs: proofs.map((each) => ({
          ...each,
          candidateId: each.candidateId.value,
        })),
      };

// When the pick was made, and how it was made again (R11-P1-105).
const pickTimingOf = (
  stored: StoredSearchPick,
): Pick<SearchPick, 'decidedAt' | 'repicked' | 'repickFailure'> => ({
  ...(stored.decidedAt === undefined
    ? {}
    : { decidedAt: new Date(stored.decidedAt) }),
  ...(stored.repicked ? { repicked: true } : {}),
  ...(stored.repickFailure === undefined
    ? {}
    : {
        repickFailure: {
          since: new Date(stored.repickFailure.since),
          ...(stored.repickFailure.lastingSince === undefined
            ? {}
            : { lastingSince: new Date(stored.repickFailure.lastingSince) }),
          last: new Date(stored.repickFailure.last),
        },
      }),
});

const storedTimingOf = (
  pick: SearchPick,
): Pick<StoredSearchPick, 'decidedAt' | 'repicked' | 'repickFailure'> => ({
  ...(pick.decidedAt === undefined
    ? {}
    : { decidedAt: pick.decidedAt.toISOString() }),
  ...(pick.repicked ? { repicked: true } : {}),
  ...(pick.repickFailure === undefined
    ? {}
    : {
        repickFailure: {
          since: pick.repickFailure.since.toISOString(),
          ...(pick.repickFailure.lastingSince === undefined
            ? {}
            : { lastingSince: pick.repickFailure.lastingSince.toISOString() }),
          last: pick.repickFailure.last.toISOString(),
        },
      }),
});

export const pickOf = (stored: StoredSearchPick | null): SearchPick | null =>
  stored &&
  (stored.outcome === 'picked'
    ? {
        outcome: 'picked',
        candidateId: CandidateId.of(stored.candidateId),
        ...(stored.forCanary ? { forCanary: true } : {}),
        ...(stored.controlUntold ? { controlUntold: true } : {}),
        ...proofsOf(stored.proofs),
        ...pickTimingOf(stored),
      }
    : {
        outcome: 'declined',
        reason: stored.reason,
        ...(stored.compared === undefined ? {} : { compared: stored.compared }),
        ...(stored.leftToAPerson === undefined
          ? {}
          : { leftToAPerson: CandidateId.of(stored.leftToAPerson) }),
        ...proofsOf(stored.proofs),
        ...pickTimingOf(stored),
      });

export const storedPick = (pick: SearchPick | null): StoredSearchPick | null =>
  pick &&
  (pick.outcome === 'picked'
    ? {
        outcome: 'picked',
        candidateId: pick.candidateId.value,
        ...(pick.forCanary ? { forCanary: true } : {}),
        ...(pick.controlUntold ? { controlUntold: true } : {}),
        ...storedProofsOf(pick.proofs),
        ...storedTimingOf(pick),
      }
    : {
        outcome: 'declined',
        reason: pick.reason,
        ...(pick.compared === undefined ? {} : { compared: pick.compared }),
        ...(pick.leftToAPerson === undefined
          ? {}
          : { leftToAPerson: pick.leftToAPerson.value }),
        ...storedProofsOf(pick.proofs),
        ...storedTimingOf(pick),
      });
