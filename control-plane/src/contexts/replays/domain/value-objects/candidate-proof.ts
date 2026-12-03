import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';

export interface SignTally {
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
}

export interface SignTest extends SignTally {
  // One-sided: the chance of at least this many wins among the non-tied tasks if the candidate did no better.
  readonly pValue: number;
  // The candidates gated in the search, which Bonferroni divides the family alpha by.
  readonly candidates: number;
  readonly alpha: number;
  readonly passes: boolean;
}

export interface PatternGate extends SignTest {
  readonly searchedDrop: number | null;
  readonly heldOutDrop: number | null;
  // The held-out drop is less than half the searched one: it fits the tasks its proposer saw.
  readonly fitted: boolean;
}

export interface ControlSizing {
  readonly margin: number;
  readonly discordance: number;
  // The variance of one task's loss if the candidate were the live config again, from the discordance and the repeats a side.
  readonly nullVariance: number;
  readonly needed: number;
}

export type CatastropheVerdict = 'held' | 'broken' | 'underpowered';

export interface CatastropheBound extends ControlSizing {
  readonly tasks: number;
  // The mean loss in task success against the live config; negative when the candidate did better.
  readonly loss: number | null;
  // The one-sided 95% upper bound on that loss.
  readonly bound: number | null;
  readonly verdict: CatastropheVerdict;
}

// What the strict gate measured for a candidate when the search picked: gate (a) on a pattern search's signal, gate (b) on the control tasks.
export interface CandidateProof {
  readonly candidateId: CandidateId;
  readonly pattern: PatternGate | null;
  readonly control: CatastropheBound;
}
