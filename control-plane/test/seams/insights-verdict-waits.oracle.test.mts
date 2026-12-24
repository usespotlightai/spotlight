import type { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
// How long an outcome waits for a verdict on a run, and what it then measures of it.
//
//   ended a day ago, nobody decided yet  // → waits six more days
import {
  followUpSpanOf,
  measuredRunOf,
  verdictWaitEnd,
} from '@insights/domain/services/measured-runs';
import { settledRunOf } from '@insights/domain/services/settled-run';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import type { RunPullRequest } from '@insights/domain/value-objects/run-fact.vo';
import { checkOf, costedRecord } from '@insights/runs.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2026, 8, 1);
const at = (hours: number): Date => new Date(START + hours * HOUR);
const ENDED = 2;
const DECIDED = 5;
const WEEK = 7 * 24;

// Whether each has a verdict and what it is, and whether the outcome can wait for one.
const FATES = {
  accepted: { verdict: true, waits: false, until: DECIDED },
  'sent back': { verdict: false, waits: false, until: DECIDED },
  merged: { verdict: true, waits: false, until: DECIDED },
  failed: { verdict: null, waits: true, until: null },
  undecided: { verdict: null, waits: true, until: null },
  'closed unmerged': { verdict: null, waits: false, until: null },
} as const;

type Fate = keyof typeof FATES;

const FATE_NAMES = [
  'accepted',
  'sent back',
  'merged',
  'failed',
  'undecided',
  'closed unmerged',
] as const satisfies readonly Fate[];
const SINCE = [0, 1, WEEK - 1, WEEK, WEEK + 1] as const;

const CHECKS = ['failed', 'passed', null] as const;

const factOf = (fate: Fate, checks: (typeof CHECKS)[number]) => {
  const by = UserId.of('user_ada');
  const ended: RunRecord = costedRecord('run_1', {
    startedAt: at(0),
    endedAt: at(ENDED),
    amount: 3,
    ending: fate === 'failed' ? 'failed' : 'completed',
  });
  const asked = fate === 'merged' ? ended.recordAsked() : ended;
  const decided =
    fate === 'accepted' || fate === 'sent back'
      ? asked.recordAction(
          PersonAction.of(
            fate === 'accepted' ? 'accepted' : 'sent-back',
            at(DECIDED),
            by,
          ),
        )
      : asked;
  const checked =
    checks === null ? decided : decided.recordCheck(checkOf(checks, at(3)));
  const pullRequest: RunPullRequest | null =
    fate === 'merged' || fate === 'closed unmerged'
      ? {
          pullRequest: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
          state: fate === 'merged' ? 'merged' : 'closed',
          openedAt: at(1),
          closedAt: at(DECIDED),
        }
      : null;

  return checked.factWith(null, pullRequest, null, null);
};

oracleProperty({
  id: 'insights-verdict-waits',
  law: {
    statement:
      'An outcome waits for a run’s verdict for a week after it ended, and no longer than it can still get one. A run with a verdict is measured by its cost, its time and the follow-ups between its end and the decision. A failed run settles at once.',
    authority:
      "measured-runs.spec.ts: 'measures a run that handed its work on to the next station as one that did its work', 'counts its follow-ups up to its end, and waits for no verdict' and 'still waits for a verdict on a run that neither handed on nor was decided'. settled-run.spec.ts: 'settles a failed run at once, with no verdict, so neither counts it as sent back'.",
    limits: 'Not a run that was followed or passed on.',
  },
  owns: [
    'src/contexts/insights/domain/services/measured-runs.ts#verdictWaitEnd',
    'src/contexts/insights/domain/services/measured-runs.ts#followUpSpanOf',
    'src/contexts/insights/domain/services/measured-runs.ts#measuredRunOf',
    'src/contexts/insights/domain/services/measured-runs.ts#decidedAt',
    'src/contexts/insights/domain/services/settled-run.ts#settledRunOf',
  ],
  histories: FATE_NAMES.flatMap((fate) =>
    SINCE.flatMap((hours) => CHECKS.map((checks) => ({ fate, hours, checks }))),
  ),
  label: ({ fate, hours, checks }) =>
    `${fate}, ${hours} hours after it ended, checks ${checks ?? 'unknown'}`,
  resolve: (history) => history,
  model: ({ fate, hours, checks }) => {
    const { verdict, waits, until } = FATES[fate];
    const waiting = waits && hours < WEEK;

    return {
      waitsUntil: waiting ? ENDED + WEEK : null,
      settled: fate === 'failed' || !waiting,
      sentBackOrHeld: verdict === null ? null : !verdict,
      checkFailed: checks === 'failed',
      followUps:
        until === null ? null : { task: 'task_1', after: ENDED, before: until },
      measured:
        verdict === null
          ? null
          : {
              succeeded: verdict,
              sentBackOrHeld: !verdict,
              followUps: 2,
              cost: 3,
              hours: 2,
              run: 'run_1',
              began: 0,
              size: 'small',
              asked: fate === 'merged',
            },
    };
  },
  driver: noting(({ fate, hours, checks }, observe) => {
    const fact = factOf(fate, checks);

    if (!fact) {
      throw new Error('the run has ended');
    }

    const now = at(ENDED + hours);
    const hourOf = (date: Date | null) =>
      date === null ? null : (date.getTime() - START) / HOUR;
    const span = followUpSpanOf(fact);
    const measured = measuredRunOf(fact, 2);
    const settled = settledRunOf(fact, now);

    observe('waits', {
      waitsUntil: hourOf(verdictWaitEnd(fact, now)),
      settled: settled.settled,
      sentBackOrHeld: settled.sentBackOrHeld,
      checkFailed: settled.checkFailed,
      followUps: span && {
        task: span.taskId.value,
        after: hourOf(span.after),
        before: hourOf(span.before),
      },
      measured: measured && {
        succeeded: measured.succeeded,
        sentBackOrHeld: measured.sentBackOrHeld,
        followUps: measured.followUps,
        cost: measured.cost?.amount ?? null,
        hours: measured.runTimeMs / HOUR,
        run: measured.runId.value,
        began: hourOf(measured.beganAt),
        size: measured.size,
        asked: measured.asked,
      },
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'waits',
      'a week, while it can get one',
      seen(observations, 'waits'),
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
      law: 'a week, while it can get one',
      history: { enumerated: 1 },
      corrupt: saying('waits', 'nothing'),
    },
  ],
});
