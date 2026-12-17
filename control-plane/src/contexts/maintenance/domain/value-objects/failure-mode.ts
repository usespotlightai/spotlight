import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';

/**
 * Whether a replay can prove a fix on the mode's per-run signal: `yes` from
 * the journal alone, `conditional` when the signal is noisy enough that the
 * pattern's tasks must show it above the other tasks, `judge-stable` once the
 * judge marks the claim the same way twice.
 */
export type SignalGate = 'yes' | 'conditional' | 'judge-stable';

export type FailureModeRule =
  | { readonly gate: SignalGate }
  | { readonly gate: 'no'; readonly why: string };

// The per-run binary signal a replay run is scored on. A run shows the pattern when the signal holds.
export type PatternSignal =
  | { readonly mode: 'failing-tool-call'; readonly failure: string }
  | { readonly mode: 'retry-loop'; readonly loop: string; readonly k: number }
  | { readonly mode: 'rediscovery'; readonly reads: readonly string[] }
  | { readonly mode: 'wasted-order'; readonly pair: string }
  | { readonly mode: 'context-pressure'; readonly share: number }
  | { readonly mode: 'slow-setup'; readonly percent: number }
  | {
      readonly mode: 'cost-outlier';
      readonly amount: number;
      readonly currency: string;
      // How many times its baseline the pattern cost when found; absent on signals registered before it was kept.
      readonly times?: number;
    }
  // A judge marks the claim on a replayed run; a live run shows it once a correction of the pattern faults it.
  | {
      readonly mode: 'judged-claim';
      readonly claim: string;
      readonly pattern: string;
    };

export const FAILURE_MODES = {
  'failing-tool-call': { gate: 'yes' },
  'retry-loop': { gate: 'yes' },
  rediscovery: { gate: 'yes' },
  'wasted-order': { gate: 'yes' },
  'context-pressure': { gate: 'yes' },
  'slow-setup': { gate: 'conditional' },
  'cost-outlier': { gate: 'conditional' },
  'unused-skill': {
    gate: 'no',
    why: 'the change removes the skill, so no run can show it is missed',
  },
  'hand-off-bounce': {
    gate: 'no',
    why: 'a replay has no next station to send the work back',
  },
  'checks-after-hand-over': {
    gate: 'no',
    why: 'the checks run after the hand-over, which a replay never reaches',
  },
  'needless-ask': {
    gate: 'no',
    why: 'a replay asks no person, so only live runs show it',
  },
  'ineffective-memory': {
    gate: 'no',
    why: 'whether a memory helps shows only over many live runs',
  },
} as const satisfies Readonly<Record<UsageDetector, FailureModeRule>>;

export const CORRECTION_MODE: FailureModeRule = { gate: 'judge-stable' };

// The runner gives these only on live runs: a replay answers no ask. A replay owes the pull request its original owed, so that refusal is not here (R11-P1-90).
export const LIVE_ONLY_REFUSALS = [
  'a person already answered this ask',
] as const;

export const failsOnlyLive = (signal: PatternSignal): boolean =>
  signal.mode === 'failing-tool-call' &&
  LIVE_ONLY_REFUSALS.some((refusal) => signal.failure.includes(refusal));
