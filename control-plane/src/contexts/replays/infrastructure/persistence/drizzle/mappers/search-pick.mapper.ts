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

export const pickOf = (stored: StoredSearchPick | null): SearchPick | null =>
  stored &&
  (stored.outcome === 'picked'
    ? {
        outcome: 'picked',
        candidateId: CandidateId.of(stored.candidateId),
        ...(stored.forCanary ? { forCanary: true } : {}),
        ...(stored.controlUntold ? { controlUntold: true } : {}),
        ...proofsOf(stored.proofs),
      }
    : {
        outcome: 'declined',
        reason: stored.reason,
        ...(stored.compared === undefined ? {} : { compared: stored.compared }),
        ...(stored.leftToAPerson === undefined
          ? {}
          : { leftToAPerson: CandidateId.of(stored.leftToAPerson) }),
        ...(stored.waitingCandidate === undefined
          ? {}
          : { waitingCandidate: CandidateId.of(stored.waitingCandidate) }),
        ...proofsOf(stored.proofs),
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
      }
    : {
        outcome: 'declined',
        reason: pick.reason,
        ...(pick.compared === undefined ? {} : { compared: pick.compared }),
        ...(pick.leftToAPerson === undefined
          ? {}
          : { leftToAPerson: pick.leftToAPerson.value }),
        ...(pick.waitingCandidate === undefined
          ? {}
          : { waitingCandidate: pick.waitingCandidate.value }),
        ...storedProofsOf(pick.proofs),
      });
