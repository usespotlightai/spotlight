import type { SearchWarning } from '@replays/domain/services/search-warnings';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { SearchSkipReason } from '@replays/domain/value-objects/search-skip-reason';
import type { SearchTrigger } from '@replays/domain/value-objects/search-trigger';
import { firstOf } from '@shared-kernel/domain/item-at';

const HOUR_MS = 60 * 60 * 1000;

const DAY_MS = 24 * HOUR_MS;

const after = (at: Date, ms: number): Date => new Date(at.getTime() + ms);

export const BUSY_RECHECK_MS = HOUR_MS;

export const SET_RECHECK_MS = DAY_MS;

// A station the set's gates refuse is looked at again each period of its policy, at least daily, so it searches once they clear.
export const refusedRecheckAfter = (now: Date, periodMs: number): Date =>
  after(now, Math.min(periodMs, SET_RECHECK_MS));

// Searches a team's schedules run at once, so that the first calibrations of a new line take turns on a small host. A pattern's search takes a station from a scheduled one, so these never hold it back.
const SCHEDULED_AT_ONCE = 2;

export const schedulesCrowded = (
  active: readonly { readonly trigger: SearchTrigger }[],
): boolean =>
  active.filter((each) => each.trigger === 'schedule').length >=
  SCHEDULED_AT_ONCE;

export type ScheduleVerdict =
  | {
      readonly kind: 'start';
      readonly trigger: SearchTrigger;
      readonly policy: SearchPolicy;
    }
  | {
      readonly kind: 'skip';
      readonly reason: SearchSkipReason;
      readonly checkAfter: Date;
    }
  | { readonly kind: 'wait'; readonly checkAfter: Date };

export type SetSkipReason = Extract<
  SearchSkipReason,
  | 'set-too-small'
  | 'noisy'
  | 'judge-unstable'
  | 'flaky-checks'
  | 'no-headroom'
  | 'replay-off-live'
  | 'replay-uncalibrated'
  | 'calibrating'
  | 'awaiting-live-runs'
  | 'no-fresh-held-out'
  | 'ceiling-too-low'
  | 'no-agent'
  | 'control-underpowered'
>;

export type SetVerdict =
  | { readonly kind: 'go'; readonly agent: SearchAgent | null }
  | {
      readonly kind: 'skip';
      readonly reason: SetSkipReason;
      readonly checkAfter: Date;
      readonly warning: SearchWarning | null;
    };

export const monthStartOf = (at: Date): Date =>
  new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));

export const nextMonthStartOf = (at: Date): Date =>
  new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));

// Why the month has no room for a search: what it committed, what second judgings hold until their verdicts are in, or that a whole month is too small.
export type MonthRefusal = 'over-month' | 'awaiting-verdicts' | 'beyond-month';

// A sized search the month refused is looked at again daily, as room frees when a running search ends below its ceiling; one at a written ceiling, or one no whole month holds, waits for the next month. One only second judgings keep out is looked at again in an hour, as their verdicts free the room.
export const monthRecheckAfter = (
  now: Date,
  policy: Pick<SearchPolicy, 'ceilingSized' | 'periodMilliseconds'>,
  refused: MonthRefusal = 'over-month',
): Date => {
  if (refused === 'awaiting-verdicts') {
    return after(now, BUSY_RECHECK_MS);
  }

  return policy.ceilingSized && refused === 'over-month'
    ? refusedRecheckAfter(now, policy.periodMilliseconds)
    : nextMonthStartOf(now);
};

/** When a station counts its search requests afresh after `at`: the start of the next UTC day. */
export const requestsResetAfter = (at: Date): Date =>
  new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1),
  );

// When a station that refused a search request may take it again by itself: one at its request limit once its count resets, any other once a busy station is looked at again.
// A change to what the refusal was decided on (a search settled, a calibration, the line) lifts it sooner.
export const requestRetryAt = (atRequestLimit: boolean, now: Date): Date =>
  atRequestLimit ? requestsResetAfter(now) : after(now, BUSY_RECHECK_MS);

// A month without room for the search's smallest plan refuses it when readiness sizes it (searchBudgetOf), or when the line's budget admits it.
export type RequestRefusal =
  | 'result-pending'
  | 'pull-request-open'
  | 'monthly-ceiling'
  | 'request-limit';

export const requestRefusalOf = (input: {
  readonly resultPending: boolean;
  readonly pullRequestOpen: boolean;
  readonly takesRequest: boolean;
}): RequestRefusal | null => {
  if (input.resultPending) {
    return 'result-pending';
  }
  if (input.pullRequestOpen) {
    return 'pull-request-open';
  }
  return input.takesRequest ? null : 'request-limit';
};

export interface DueInput {
  readonly policy: SearchPolicy | null;
  readonly lastStartedAt: Date | null;
  readonly cooldownFrom: Date | null;
  readonly alertPendingSince: Date | null;
  readonly now: Date;
  readonly busy: boolean;
  // The team's schedules already run as many searches as they may at once.
  readonly crowded: boolean;
  readonly pullRequestOpen: boolean;
}

export const dueVerdict = (input: DueInput): ScheduleVerdict => {
  const { policy, lastStartedAt, cooldownFrom, now } = input;

  if (!policy?.enabled) {
    return { kind: 'wait', checkAfter: after(now, SET_RECHECK_MS) };
  }
  if (input.busy) {
    return { kind: 'wait', checkAfter: after(now, BUSY_RECHECK_MS) };
  }

  const periodEnd = lastStartedAt
    ? after(lastStartedAt, policy.periodMilliseconds)
    : null;
  const alerted = policy.onAlert && input.alertPendingSince !== null;

  if (!alerted && periodEnd && now < periodEnd) {
    return { kind: 'wait', checkAfter: periodEnd };
  }
  if (!alerted && input.crowded) {
    return { kind: 'wait', checkAfter: after(now, BUSY_RECHECK_MS) };
  }

  const cooldownEnd = cooldownFrom
    ? after(cooldownFrom, policy.cooldownMilliseconds)
    : null;

  if (cooldownEnd && now < cooldownEnd) {
    return { kind: 'skip', reason: 'cooldown', checkAfter: cooldownEnd };
  }
  if (input.pullRequestOpen) {
    return {
      kind: 'skip',
      reason: 'pull-request-open',
      checkAfter: after(now, BUSY_RECHECK_MS),
    };
  }
  return { kind: 'start', trigger: alerted ? 'alert' : 'schedule', policy };
};

export interface SetInput {
  readonly now: Date;
  readonly periodMs: number;
  readonly tooSmall: boolean;
  readonly calibrating: boolean;
  // The live config replaced another and has too few live runs of its own to price its calibration.
  readonly awaitingLiveRuns: boolean;
  readonly warnings: readonly SearchWarning[];
  readonly objective: SearchObjective;
  readonly freshHeldOut: boolean;
  readonly affordable: boolean;
  readonly agent: SearchAgent | null;
  readonly needsAgent: boolean;
  // A low-risk change a canary of live work proves goes on where replays do not track live work.
  readonly replaysUntrusted?: boolean;
}

const HEALTH_SKIPS = [
  'replay-off-live',
  'replay-uncalibrated',
  'noisy',
  'judge-unstable',
  'flaky-checks',
  'no-headroom',
] as const satisfies readonly (SearchSkipReason & SearchWarning['kind'])[];

export type HealthSkip = (typeof HEALTH_SKIPS)[number];

export interface HealthRefusal {
  readonly reason: HealthSkip;
  readonly warning: Extract<SearchWarning, { readonly kind: HealthSkip }>;
}

export const isHealthSkip = (reason: SearchSkipReason): reason is HealthSkip =>
  (HEALTH_SKIPS as readonly SearchSkipReason[]).includes(reason);

// The skips that say the station's replays do not track live work: a canary of live work stands in for them.
const REPLAY_TRUST_SKIPS: readonly HealthSkip[] = [
  'replay-off-live',
  'replay-uncalibrated',
];

const isReplayTrustSkip = (reason: string): boolean =>
  (REPLAY_TRUST_SKIPS as readonly string[]).includes(reason);

// The aim Spotlight's search starts with instead, when refused because replays do not track live work: its low-risk change, which a canary of live work proves (R11-P2-61). Null when it stays refused.
export const aimPastUntrustedReplays = (input: {
  readonly aim: PatternAim | null;
  readonly refusal: string;
  readonly byPerson: boolean;
}): PatternAim | null =>
  input.aim?.aimsAtLowRiskChange === true &&
  !input.aim.replaysUntrusted &&
  !input.byPerson &&
  isReplayTrustSkip(input.refusal)
    ? input.aim.withoutReplayTrust()
    : null;

// What the set's health and its calibration refuse a search for, in the order the schedule says them; a search not for success has no headroom to need.
export const healthRefusalsOf = (
  warnings: readonly SearchWarning[],
  objective: SearchObjective,
  replaysUntrusted = false,
): readonly HealthRefusal[] =>
  HEALTH_SKIPS.filter(
    (each) =>
      (objective === 'success' || each !== 'no-headroom') &&
      !(replaysUntrusted && isReplayTrustSkip(each)),
  ).flatMap((reason) => {
    const warning = warnings.find(
      (each): each is HealthRefusal['warning'] => each.kind === reason,
    );

    return warning ? [{ reason, warning }] : [];
  });

export const setVerdict = (input: SetInput): SetVerdict => {
  const skip = (
    reason: SetSkipReason,
    warning: SearchWarning | null = null,
  ): SetVerdict => ({
    kind: 'skip',
    reason,
    checkAfter: refusedRecheckAfter(input.now, input.periodMs),
    warning,
  });
  const warned = firstOf(
    healthRefusalsOf(input.warnings, input.objective, input.replaysUntrusted),
  );

  if (input.tooSmall) {
    return skip('set-too-small');
  }
  if (input.calibrating) {
    return skip('calibrating');
  }
  if (warned !== undefined) {
    return skip(warned.reason, warned.warning);
  }
  if (!input.freshHeldOut) {
    return skip('no-fresh-held-out');
  }
  if (!input.affordable) {
    return skip('ceiling-too-low');
  }
  if (input.needsAgent && !input.agent) {
    return skip('no-agent');
  }
  if (input.awaitingLiveRuns) {
    return {
      kind: 'skip',
      reason: 'awaiting-live-runs',
      checkAfter: after(input.now, BUSY_RECHECK_MS),
      warning: null,
    };
  }

  return { kind: 'go', agent: input.agent };
};
