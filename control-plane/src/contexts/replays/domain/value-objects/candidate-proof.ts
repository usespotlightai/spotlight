import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { RegressionLimit } from '@replays/domain/value-objects/regression-limit';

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

// The bar gate (a) held candidates to on new tasks: the sign test on `tasks`, or fewer when the live config showed the pattern on every repeat of the first ones (`probed` of them, when it did not).
export type GateBar =
  | {
      readonly kind: 'sign';
      readonly tasks: number;
      readonly probed: number | null;
    }
  | {
      readonly kind: 'every-repeat';
      readonly tasks: number;
      readonly instead: number;
      readonly repeats: number;
    };

export interface PatternGate extends SignTest {
  // Absent when gate (a) decided on the held-out tasks.
  readonly bar?: GateBar;
  // Decided on every held-out task, as the pattern shows on every task of the station.
  readonly stationWide?: boolean;
  readonly searchedDrop: number | null;
  readonly heldOutDrop: number | null;
  // The held-out drop is less than half the searched one: it fits the tasks its proposer saw.
  readonly fitted: boolean;
}

// The A/A discordance a station's noise is read at, and whether Spotlight assumed it because nothing measured it.
export interface NoiseDiscordance {
  readonly discordance: number;
  readonly assumed: boolean;
}

export interface ControlSizing {
  readonly margin: number;
  readonly discordance: number;
  // The live config's A/A discordance was not measured, so the sizing assumed the most the standard allows.
  readonly assumed?: true;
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
  // The regression limit the pick held it to; null when none applied, absent on picks from before it was recorded.
  readonly regressionLimit?: RegressionLimit | null;
}
