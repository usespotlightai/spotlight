import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import type {
  SignTally,
  SignTest,
} from '@replays/domain/value-objects/candidate-proof';

const FAMILY_ALPHA = 0.05;

// P(X >= wins) for X ~ Binomial(n, 1/2), counted exactly in whole numbers.
export const upperTailOf = (wins: number, n: number): number => {
  if (wins <= 0) {
    return 1;
  }
  if (wins > n) {
    return 0;
  }

  let choose = 1n;
  let tail = 0n;

  for (let each = 0; each <= n; each += 1) {
    if (each >= wins) {
      tail += choose;
    }
    choose = (choose * BigInt(n - each)) / BigInt(each + 1);
  }

  return Number(tail) / 2 ** n;
};

// The family alpha, split evenly between the candidates a search gated.
export const alphaOf = (candidates: number): number =>
  FAMILY_ALPHA / Math.max(1, Math.floor(candidates));

const counted = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

export const signTestOf = (tally: SignTally, candidates: number): SignTest => {
  if (![tally.wins, tally.losses, tally.ties].every(counted)) {
    throw new InvalidSearchError('tests a candidate on whole task counts');
  }

  const gated = Math.max(1, Math.floor(candidates));
  const alpha = alphaOf(gated);
  const pValue = upperTailOf(tally.wins, tally.wins + tally.losses);

  return {
    wins: tally.wins,
    losses: tally.losses,
    ties: tally.ties,
    pValue,
    candidates: gated,
    alpha,
    passes: pValue <= alpha,
  };
};
