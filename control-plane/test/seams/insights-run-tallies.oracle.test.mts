// What a station's runs add up to.
//
//   a run sent back, a cancelled one  // → one run, sent back; one cancelled, in no other count
import { runTally } from '@insights/domain/services/run-tally';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import { ownedRecordOf } from '@insights/insights.fake-spec';
import { checkOf, costedRecord, factsWith } from '@insights/runs.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const AT = new Date(Date.UTC(2026, 8, 30, 12));
const by = (kind: 'sent-back' | 'accepted') =>
  PersonAction.of(kind, AT, UserId.of('user_ada'));

// Each kind of run, and all that it adds to.
const RUNS = {
  failed: { minutes: 1, usd: 1, adds: ['ran', 'failed', 'failed resolution'] },
  'timed out': {
    minutes: 2,
    usd: 2,
    adds: ['ran', 'failed', 'timed out', 'other'],
  },
  'timed out, then cancelled': {
    minutes: 3,
    usd: 4,
    adds: ['ran', 'failed', 'timed out', 'other'],
  },
  cancelled: { minutes: 9, usd: 99, adds: ['cancelled'] },
  'sent back': { minutes: 4, usd: 8, adds: ['ran', 'sent back', 'came back'] },
  accepted: { minutes: 5, usd: null, adds: ['ran', 'accepted', 'succeeded'] },
  merged: {
    minutes: 6,
    usd: 16,
    adds: ['ran', 'accepted', 'succeeded', 'merged', 'checks passed'],
  },
  'passed on': {
    minutes: null,
    usd: 32,
    adds: ['ran', 'moved on', 'succeeded', 'passed', 'checks failed'],
  },
} as const;

type Kind = keyof typeof RUNS;

const KINDS = [
  'failed',
  'timed out',
  'timed out, then cancelled',
  'cancelled',
  'sent back',
  'accepted',
  'merged',
  'passed on',
] as const satisfies readonly Kind[];

const recordOf = (kind: Kind, index: number) => {
  const { minutes, usd } = RUNS[kind];
  const run = costedRecord(`run ${index}`, {
    taskId: `task ${index}`,
    ending:
      kind === 'failed'
        ? 'failed'
        : kind === 'timed out'
          ? 'exhausted'
          : kind === 'cancelled' || kind === 'timed out, then cancelled'
            ? 'cancelled'
            : 'completed',
    failure:
      kind === 'failed'
        ? 'exited'
        : kind === 'timed out' || kind === 'timed out, then cancelled'
          ? 'timed-out'
          : null,
    ms: minutes === null ? null : minutes * 60_000,
    amount: usd,
    currency: usd === null ? null : 'USD',
  });

  if (kind === 'sent back' || kind === 'accepted') {
    return run.recordAction(by(kind === 'accepted' ? 'accepted' : 'sent-back'));
  }
  if (kind === 'merged') {
    return run.recordCheck(checkOf('passed', AT));
  }

  return kind === 'passed on'
    ? run
        .recordCheck(checkOf('failed', AT))
        .passTo(StationPass.of(StationId.of('station_2'), AT))
    : run;
};

oracleProperty({
  id: 'insights-run-tallies',
  law: {
    statement:
      'Each run that ran counts once, in one resolution and one station outcome. Cancelled runs are counted apart and add to nothing else, unless they were cancelled waiting to retry after a time-out: those ran, and failed. Cost adds up the priced runs and says how many had no price, and the median and ninetieth percentile are of the times known.',
    authority:
      "run-tally.spec.ts: 'counts cancelled runs apart, and leaves them out of everything else', 'counts a run that timed out as failed, whether it failed or ran out of tries, and names it timed out', 'gives each run one resolution', 'counts station success by the one rule', and 'takes the middle of an even number of times as their mean'. run-end.vo.ts: a cancelled run ran only when Runs names the time-out it waited to retry.",
    limits:
      'One currency, each run on a task of its own, and at most four runs.',
  },
  owns: [
    'src/contexts/insights/domain/services/run-tally.ts#runTally',
    'src/contexts/insights/domain/services/measures.ts#medianOf',
    'src/contexts/insights/domain/services/measures.ts#percentileOf',
    'src/contexts/insights/domain/value-objects/run-end.vo.ts#RunEnd.ran',
  ],
  histories: sequences(KINDS, 4),
  label: (kinds) => kinds.join('; ') || 'no runs',
  resolve: (kinds) => kinds,
  model: (kinds) => {
    const ran = kinds.filter((each) => each !== 'cancelled');
    const adding = (what: string) =>
      kinds.filter((each) => RUNS[each].adds.some((added) => added === what))
        .length;
    const known = <T,>(values: readonly (T | null)[]): T[] =>
      values.flatMap((each) => (each === null ? [] : [each]));
    const prices = known<number>(ran.map((each) => RUNS[each].usd));
    const times = known<number>(ran.map((each) => RUNS[each].minutes)).sort(
      (one, other) => one - other,
    );
    const middles = times.filter(
      (_, index) => Math.abs(index - (times.length - 1) / 2) < 1,
    );

    return {
      runs: ran.length,
      cancelled: adding('cancelled'),
      failed: adding('failed'),
      timedOut: adding('timed out'),
      checksPassed: adding('checks passed'),
      checksFailed: adding('checks failed'),
      resolutions: {
        accepted: adding('accepted'),
        sentBack: adding('sent back'),
        movedOn: adding('moved on'),
        failed: adding('failed resolution'),
        other: adding('other'),
      },
      stationOutcomes: {
        succeeded: adding('succeeded'),
        cameBack: adding('came back'),
        noVerdict: ran.length - adding('succeeded') - adding('came back'),
      },
      passed: adding('passed'),
      merged: adding('merged'),
      usd: prices.length > 0 ? prices.reduce((sum, each) => sum + each) : null,
      unpriced: ran.length - prices.length,
      median:
        middles.length > 0
          ? middles.reduce((sum, each) => sum + each) / middles.length
          : null,
      // Up to four times, nine in ten of them is all of them.
      p90: times.length > 0 ? Math.max(...times) : null,
    };
  },
  driver: noting((kinds, observe) => {
    const tally = runTally(
      factsWith(
        kinds.map(recordOf),
        kinds.flatMap((kind, index) =>
          kind === 'merged'
            ? [
                ownedRecordOf(`task ${index}`, {
                  openedAt: AT,
                  closedAt: AT,
                  merged: true,
                }),
              ]
            : [],
        ),
      ),
    );

    observe('tally', {
      runs: tally.runs,
      cancelled: tally.cancelled,
      failed: tally.failed,
      timedOut: tally.timedOut,
      checksPassed: tally.checksPassed,
      checksFailed: tally.checksFailed,
      resolutions: tally.resolutions,
      stationOutcomes: tally.stationOutcomes,
      passed: tally.passed,
      merged: tally.merged,
      usd: tally.cost?.amount ?? null,
      unpriced: tally.unpriced,
      median: tally.medianMs === null ? null : tally.medianMs / 60_000,
      p90: tally.p90Ms === null ? null : tally.p90Ms / 60_000,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'tally',
      'each run counts once',
      seen(observations, 'tally'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'each run counts once',
      history: { enumerated: 1 },
      corrupt: saying('tally', 'nothing'),
    },
  ],
});
