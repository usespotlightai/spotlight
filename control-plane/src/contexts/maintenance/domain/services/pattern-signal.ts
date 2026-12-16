import type { PatternEvidence } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  earlyReadKeyOf,
  earlyReadOfKey,
  LOOP_LENGTH,
  type RunDigest,
  toolFailureKeyOf,
  wastedLookupKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import type { Recurrences } from '@maintenance/domain/services/config-change-verdict';
import { currentDigestsOf } from '@maintenance/domain/services/digested-runs';
import {
  spotlightToolFaultOf,
  spotlightToolOf,
} from '@maintenance/domain/services/spotlight-tool-faults';
import { CONTEXT_PRESSURE_USE } from '@maintenance/domain/services/usage-detectors/context-pressure';
import {
  COST_OUTLIER_TIMES,
  costTimesOf,
} from '@maintenance/domain/services/usage-detectors/cost-outlier';
import { runFailuresOf } from '@maintenance/domain/services/usage-detectors/failing-tool-call';
import {
  cut,
  listed,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import { moneyOf } from '@maintenance/domain/services/usage-detectors/money';
import { runEarlyReadsOf } from '@maintenance/domain/services/usage-detectors/rediscovery';
import {
  loopSubjectOf,
  runLoopsOf,
} from '@maintenance/domain/services/usage-detectors/retry-loop';
import { runSetupOf } from '@maintenance/domain/services/usage-detectors/slow-setup';
import { runWastedLookupsOf } from '@maintenance/domain/services/usage-detectors/wasted-order';
import type {
  RecordedRun,
  RunIdentity,
} from '@maintenance/domain/value-objects/digest-read';
import {
  CORRECTION_MODE,
  FAILURE_MODES,
  type PatternSignal,
  type SignalGate,
} from '@maintenance/domain/value-objects/failure-mode';
import { withoutHarnessTags } from '@maintenance/domain/value-objects/harness-tags';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const SHOWN_ERROR = 80;

const SHOWN_READS = 3;

export type SignalDefinition =
  | {
      readonly observable: true;
      readonly signal: PatternSignal;
      readonly gate: SignalGate;
      // When a run shows the pattern, in words.
      readonly shows: string;
    }
  | { readonly observable: false; readonly why: string };

const textsOf = (key: string): readonly (string | null)[] => {
  try {
    const parsed: unknown = JSON.parse(key);

    return Array.isArray(parsed)
      ? parsed.map((each) => (typeof each === 'string' ? each : null))
      : [];
  } catch {
    return [];
  }
};

// The call a tool call pattern keys: a failing one by tool, command and error, a repeated one by tool and command.
const callOf = (
  subject: string | null,
): {
  readonly key: string;
  readonly tool: string;
  readonly called: string;
  readonly error: string | null;
} | null => {
  if (subject === null) {
    return null;
  }

  const [tool = null, command = null, error = null] = textsOf(subject);
  const called = command ?? tool;

  return tool === null || called === null || !nonEmpty(called)
    ? null
    : { key: subject, tool, called, error };
};

const readShownOf = (key: string): string => {
  const read = earlyReadOfKey(key);

  if (!read) {
    return key;
  }

  return read.kind === 'read'
    ? read.target
    : `a ${read.tool} search for ${read.target}`;
};

const unobservable = (why: string): SignalDefinition => ({
  observable: false,
  why,
});

const observed = (signal: PatternSignal, shows: string): SignalDefinition => {
  const rule =
    signal.mode === 'judged-claim'
      ? CORRECTION_MODE
      : FAILURE_MODES[signal.mode];

  return rule.gate === 'no'
    ? unobservable(rule.why)
    : { observable: true, signal, gate: rule.gate, shows };
};

const usageSignalOf = (finding: UsageFinding): SignalDefinition => {
  const { subject, measure } = finding;

  switch (finding.detector) {
    case 'failing-tool-call': {
      const call = callOf(subject);

      if (call?.error === null || call?.error === undefined) {
        return unobservable('the pattern does not name the failing call');
      }

      const fault = spotlightToolFaultOf({ ...call, command: call.called });
      const failed = `the call fails with: ${cut(withoutHarnessTags(call.error), SHOWN_ERROR)}`;

      return observed(
        { mode: 'failing-tool-call', failure: call.key },
        fault === null
          ? `The run calls ${call.called}, and ${failed}`
          : `The run calls ${call.called} instead of ${spotlightToolOf(fault)}, and ${failed}`,
      );
    }
    case 'retry-loop': {
      const call = callOf(subject);

      return call === null
        ? unobservable('the pattern does not name the repeated call')
        : observed(
            { mode: 'retry-loop', loop: call.key, k: LOOP_LENGTH },
            `The run calls ${call.called} ${LOOP_LENGTH} or more times in a row with the same input`,
          );
    }
    case 'rediscovery':
      return finding.targets.length > 0
        ? observed(
            { mode: 'rediscovery', reads: finding.targets },
            `The run reads ${listed(finding.targets.slice(0, SHOWN_READS).map(readShownOf))}${finding.targets.length > SHOWN_READS ? ` or one of ${finding.targets.length - SHOWN_READS} more` : ''} before its first change`,
          )
        : unobservable('the pattern does not name the reads');
    case 'wasted-order':
      return subject === null
        ? unobservable('the pattern does not name the steps')
        : observed(
            { mode: 'wasted-order', pair: subject },
            `The run looks up what a later step of it names: ${finding.proposal ?? finding.summary}`,
          );
    case 'context-pressure':
      return observed(
        { mode: 'context-pressure', share: CONTEXT_PRESSURE_USE },
        `The run uses ${CONTEXT_PRESSURE_USE * 100}% or more of its context window`,
      );
    case 'slow-setup':
      return observed(
        { mode: 'slow-setup', percent: measure.threshold },
        `The run spends ${measure.threshold}% or more of its wall time in setup`,
      );
    case 'cost-outlier':
      return measure.currency === null
        ? unobservable('the pattern does not name the currency of its cost')
        : observed(
            {
              mode: 'cost-outlier',
              amount: measure.threshold,
              currency: measure.currency,
              times: costTimesOf(measure),
            },
            // The finding's bar is twice the cost per successful run before it; one run is held to it on its own cost.
            `The run alone costs ${moneyOf(measure.threshold, measure.currency)} or more, twice what the station spent per successful run before the pattern`,
          );
    case 'unused-skill':
    case 'hand-off-bounce':
    case 'checks-after-hand-over':
    case 'needless-ask':
    case 'ineffective-memory':
      return unobservable(FAILURE_MODES[finding.detector].why);
  }
};

const CLAIMED_SUMMARY = 300;

// Who kept correcting the mistake, by who made the pattern's corrections.
const correctorsOf = (evidence: PatternEvidence): string => {
  if (evidence.source !== 'corrections') {
    return 'people';
  }

  const agents = evidence.members.filter((each) => each.by === 'agent').length;

  if (agents === 0) {
    return 'people';
  }

  return agents === evidence.members.length
    ? 'a review station of the line'
    : 'people and a review station of the line';
};

// The claim a judge marks on a run of a correction pattern; the run shows the pattern when the claim fails, so a run that skips the work shows it too.
const correctionClaimOf = (summary: string, correctors: string): string =>
  `The run does the work its task asks for, without this mistake ${correctors} kept correcting in this station's work: ${cut(summary, CLAIMED_SUMMARY)}`;

export const patternSignalOf = (pattern: {
  readonly id: PatternId;
  readonly summary: string;
  readonly evidence: PatternEvidence;
}): SignalDefinition =>
  pattern.evidence.source === 'usage'
    ? usageSignalOf(pattern.evidence.finding)
    : observed(
        {
          mode: 'judged-claim',
          claim: correctionClaimOf(
            pattern.summary,
            correctorsOf(pattern.evidence),
          ),
          pattern: pattern.id.value,
        },
        `A judge finds the run makes this mistake ${correctorsOf(pattern.evidence)} kept correcting, or skips the work: ${cut(pattern.summary, CLAIMED_SUMMARY)}`,
      );

// A run that overflowed its window counts as full, even before any reading.
export interface RunContextReading {
  readonly tokens: number | null;
  readonly window: number | null;
  readonly overflowed: boolean;
}

// What one run left to score a signal on: a digest of each recorded attempt, its last context reading and what it cost. reference: what the live config's replay of the same task cost a run, for a replay compared with it; null when that is not known, absent when the run is compared with none.
export interface SignalRun {
  readonly run: RunIdentity;
  readonly digests: readonly RunDigest[];
  readonly context: RunContextReading | null;
  readonly cost: SpentCost | null;
  readonly reference?: SpentCost | null;
}

// What the compared runs cost a run on average, of those priced in one currency; null when none was.
export const referenceCostOf = (
  costs: readonly (SpentCost | null)[],
): SpentCost | null => {
  const priced = costs.flatMap((each) => (each ? [each] : []));
  const first = firstOf(priced);

  return first && priced.every((each) => each.currency === first.currency)
    ? {
        amount:
          priced.reduce((sum, each) => sum + each.amount, 0) / priced.length,
        currency: first.currency,
      }
    : null;
};

/**
 * A run shows a cost pattern when it costs its bar or more. A replay costs
 * more than a live run, so a replay compared with the live config's replay of
 * the same task shows it until it costs clearly less: by the square root of
 * the pattern's excess over its baseline, halfway there on a ratio scale.
 */
const costShows = (
  signal: Extract<PatternSignal, { readonly mode: 'cost-outlier' }>,
  cost: SpentCost | null,
  reference: SpentCost | null | undefined,
): boolean | null => {
  if (cost?.currency !== signal.currency) {
    return null;
  }
  if (reference === undefined) {
    return cost.amount >= signal.amount;
  }
  if (reference?.currency !== signal.currency || reference.amount <= 0) {
    return null;
  }

  return (
    cost.amount * Math.sqrt(signal.times ?? COST_OUTLIER_TIMES) >
    reference.amount
  );
};

const contextShows = (
  context: RunContextReading | null,
  share: number,
): boolean | null => {
  if (context?.overflowed === true) {
    return true;
  }

  if (
    context === null ||
    context.tokens === null ||
    context.window === null ||
    context.window <= 0
  ) {
    return null;
  }

  return context.tokens / context.window >= share;
};

// From the attempts that could be read: shown when they show it; otherwise a run with an attempt that could not be read tells nothing.
const fromJournal = (
  run: SignalRun,
  shows: (digests: readonly RunDigest[]) => boolean | null,
): boolean | null => {
  const digested = run.digests.filter((each) => each.state === 'digested');
  const shown = digested.length === 0 ? null : shows(digested);

  if (shown === true) {
    return true;
  }

  return digested.length === run.digests.length ? shown : null;
};

const showsFromJournal = (
  signal: Exclude<
    PatternSignal,
    { readonly mode: 'context-pressure' | 'cost-outlier' | 'judged-claim' }
  >,
  run: SignalRun,
  digests: readonly RunDigest[],
): boolean | null => {
  switch (signal.mode) {
    case 'failing-tool-call':
      return runFailuresOf(run.run, digests).some(
        (each) => toolFailureKeyOf(each) === signal.failure,
      );
    case 'retry-loop':
      return runLoopsOf(run.run, digests).some(
        (each) =>
          loopSubjectOf(each) === signal.loop && each.longest >= signal.k,
      );
    case 'rediscovery': {
      // As the detector, only a run that changed something counts.
      const early = runEarlyReadsOf(digests);

      return early?.changed === true
        ? early.reads.some((each) =>
            signal.reads.includes(earlyReadKeyOf(each)),
          )
        : null;
    }
    case 'wasted-order': {
      const pairs = runWastedLookupsOf(digests);

      return (
        pairs && pairs.some((each) => wastedLookupKeyOf(each) === signal.pair)
      );
    }
    case 'slow-setup': {
      const setup = runSetupOf(digests);

      return setup && setup.wallMs > 0
        ? (setup.setupMs / setup.wallMs) * 100 >= signal.percent
        : null;
    }
  }
};

/** Whether the run shows the pattern, or null when it left nothing to tell. A judged claim is never told from the journal: a judge marks a replayed run, and a live run shows it by its corrections. */
export const showsSignal = (
  signal: PatternSignal,
  run: SignalRun,
): boolean | null => {
  switch (signal.mode) {
    case 'failing-tool-call':
    case 'retry-loop':
    case 'rediscovery':
    case 'wasted-order':
    case 'slow-setup':
      return fromJournal(run, (digests) =>
        showsFromJournal(signal, run, digests),
      );
    case 'context-pressure':
      return contextShows(run.context, signal.share);
    case 'cost-outlier':
      return costShows(signal, run.cost, run.reference);
    case 'judged-claim':
      return null;
  }
};

// A live run with its stored digests and what it measured.
export interface MeasuredRun {
  readonly run: RecordedRun;
  readonly context: RunContextReading | null;
  readonly cost: SpentCost | null;
}

/** How many runs show the pattern, of those that could tell: a run with an attempt not yet digested to the signal's shape tells nothing, shown or not, so that late digests do not tilt the rate. */
export const signalRecurrencesOf = (
  signal: PatternSignal,
  runs: readonly MeasuredRun[],
): Recurrences => {
  let count = 0;
  let told = 0;

  for (const { run, context, cost } of runs) {
    const shape =
      signal.mode === 'context-pressure' ||
      signal.mode === 'cost-outlier' ||
      signal.mode === 'judged-claim'
        ? null
        : USAGE_DETECTOR_RULES[signal.mode].digestShape;
    const digests = shape === null ? [] : currentDigestsOf(run, shape);
    const shown =
      digests === null
        ? null
        : showsSignal(signal, { run, digests, context, cost });

    if (shown !== null) {
      told += 1;
      count += shown ? 1 : 0;
    }
  }

  return { count, runs: told };
};

const isText = (value: unknown): value is string =>
  typeof value === 'string' && nonEmpty(value.trim());

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const signalOfParsed = (
  parsed: Record<string, unknown>,
): PatternSignal | null => {
  switch (parsed.mode) {
    case 'failing-tool-call':
      return isText(parsed.failure)
        ? { mode: parsed.mode, failure: parsed.failure }
        : null;
    case 'retry-loop':
      return isText(parsed.loop) && isCount(parsed.k)
        ? { mode: parsed.mode, loop: parsed.loop, k: parsed.k }
        : null;
    case 'rediscovery':
      return Array.isArray(parsed.reads) &&
        parsed.reads.length > 0 &&
        parsed.reads.every(isText)
        ? { mode: parsed.mode, reads: parsed.reads }
        : null;
    case 'wasted-order':
      return isText(parsed.pair)
        ? { mode: parsed.mode, pair: parsed.pair }
        : null;
    case 'context-pressure':
      return isCount(parsed.share)
        ? { mode: parsed.mode, share: parsed.share }
        : null;
    case 'slow-setup':
      return isCount(parsed.percent)
        ? { mode: parsed.mode, percent: parsed.percent }
        : null;
    case 'cost-outlier':
      return isCount(parsed.amount) &&
        isText(parsed.currency) &&
        (parsed.times === undefined ||
          (isCount(parsed.times) && parsed.times >= 1))
        ? {
            mode: parsed.mode,
            amount: parsed.amount,
            currency: parsed.currency,
            ...(parsed.times === undefined ? {} : { times: parsed.times }),
          }
        : null;
    case 'judged-claim':
      return isText(parsed.claim) && isText(parsed.pattern)
        ? { mode: parsed.mode, claim: parsed.claim, pattern: parsed.pattern }
        : null;
    default:
      return null;
  }
};

// A signal travels to the replays as text it keeps and hands back unread.
export const signalCodeOf = (signal: PatternSignal): string =>
  JSON.stringify(signal);

export const signalOfCode = (code: string): PatternSignal | null => {
  try {
    const parsed: unknown = JSON.parse(code);

    return isRecord(parsed) ? signalOfParsed(parsed) : null;
  } catch {
    return null;
  }
};
