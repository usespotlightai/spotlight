import type { PatternEvidence } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  earlyReadKeyOf,
  earlyReadOfKey,
  LOOP_LENGTH,
  type RunDigest,
  toolFailureKeyOf,
  wastedLookupKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { CONTEXT_PRESSURE_USE } from '@maintenance/domain/services/usage-detectors/context-pressure';
import { runFailuresOf } from '@maintenance/domain/services/usage-detectors/failing-tool-call';
import {
  cut,
  listed,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import { moneyOf } from '@maintenance/domain/services/usage-detectors/money';
import { runEarlyReadsOf } from '@maintenance/domain/services/usage-detectors/rediscovery';
import { runLoopsOf } from '@maintenance/domain/services/usage-detectors/retry-loop';
import { runSetupOf } from '@maintenance/domain/services/usage-detectors/slow-setup';
import { runWastedLookupsOf } from '@maintenance/domain/services/usage-detectors/wasted-order';
import type { RunIdentity } from '@maintenance/domain/value-objects/digest-read';
import {
  CORRECTION_MODE,
  FAILURE_MODES,
  type PatternSignal,
  type SignalGate,
} from '@maintenance/domain/value-objects/failure-mode';
import { withoutHarnessTags } from '@maintenance/domain/value-objects/harness-tags';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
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
  readonly called: string;
  readonly error: string | null;
} | null => {
  if (subject === null) {
    return null;
  }

  const [tool = null, command = null, error = null] = textsOf(subject);
  const called = command ?? tool;

  return called === null || !nonEmpty(called)
    ? null
    : { key: subject, called, error };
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

      return call?.error === null || call?.error === undefined
        ? unobservable('the pattern does not name the failing call')
        : observed(
            { mode: 'failing-tool-call', failure: call.key },
            `The run calls ${call.called}, and the call fails with: ${cut(withoutHarnessTags(call.error), SHOWN_ERROR)}`,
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
            },
            `The run costs ${moneyOf(measure.threshold, measure.currency)} or more`,
          );
    case 'unused-skill':
    case 'hand-off-bounce':
    case 'checks-after-hand-over':
    case 'ineffective-memory':
      return unobservable(FAILURE_MODES[finding.detector].why);
  }
};

// The claim a judge marks on a run of a correction pattern; the run shows the pattern when the claim fails.
const correctionClaimOf = (summary: string): string =>
  `The work does not repeat what people corrected before: ${summary}`;

export const patternSignalOf = (pattern: {
  readonly summary: string;
  readonly evidence: PatternEvidence;
}): SignalDefinition =>
  pattern.evidence.source === 'usage'
    ? usageSignalOf(pattern.evidence.finding)
    : observed(
        { mode: 'judged-claim', claim: correctionClaimOf(pattern.summary) },
        'A judge marks the claim failed on the run',
      );

// What one run left to score a signal on: its digested attempts, its last context reading and what it cost.
export interface SignalRun {
  readonly run: RunIdentity;
  readonly digests: readonly RunDigest[];
  readonly context: { readonly tokens: number; readonly window: number } | null;
  readonly cost: SpentCost | null;
}

const digestedOf = (run: SignalRun): readonly RunDigest[] | null => {
  const digested = run.digests.filter((each) => each.state === 'digested');

  return digested.length === 0 ? null : digested;
};

const loopKeyOf = (loop: {
  readonly tool: string;
  readonly command: string | null;
}): string => JSON.stringify([loop.tool, loop.command]);

/** Whether the run shows the pattern, or null when it left nothing to tell. A judged claim is never told from the journal. */
export const showsSignal = (
  signal: PatternSignal,
  run: SignalRun,
): boolean | null => {
  const digests = digestedOf(run);

  switch (signal.mode) {
    case 'failing-tool-call':
      return (
        digests &&
        runFailuresOf(run.run, digests).some(
          (each) => toolFailureKeyOf(each) === signal.failure,
        )
      );
    case 'retry-loop':
      return (
        digests &&
        runLoopsOf(run.run, digests).some(
          (each) => loopKeyOf(each) === signal.loop && each.longest >= signal.k,
        )
      );
    case 'rediscovery': {
      const early = digests && runEarlyReadsOf(digests);

      return (
        early &&
        early.reads.some((each) => signal.reads.includes(earlyReadKeyOf(each)))
      );
    }
    case 'wasted-order': {
      const pairs = digests && runWastedLookupsOf(digests);

      return (
        pairs && pairs.some((each) => wastedLookupKeyOf(each) === signal.pair)
      );
    }
    case 'context-pressure':
      return run.context && run.context.window > 0
        ? run.context.tokens / run.context.window >= signal.share
        : null;
    case 'slow-setup': {
      const setup = digests && runSetupOf(digests);

      return setup && setup.wallMs > 0
        ? (setup.setupMs / setup.wallMs) * 100 >= signal.percent
        : null;
    }
    case 'cost-outlier':
      return run.cost?.currency === signal.currency
        ? run.cost.amount >= signal.amount
        : null;
    case 'judged-claim':
      return null;
  }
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
      return isCount(parsed.amount) && isText(parsed.currency)
        ? {
            mode: parsed.mode,
            amount: parsed.amount,
            currency: parsed.currency,
          }
        : null;
    case 'judged-claim':
      return isText(parsed.claim)
        ? { mode: parsed.mode, claim: parsed.claim }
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
