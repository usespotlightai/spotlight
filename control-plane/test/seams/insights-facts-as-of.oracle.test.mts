// What was known of a run at a moment in the past, as a replay of that moment reads it.
//
//   ended at 8, checked at 9, sent back at 10, read as of 9  // → checked, and nobody decided yet
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import type { RunPullRequest } from '@insights/domain/value-objects/run-fact.vo';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import { checkOf, endOf, WORKSPACE } from '@insights/runs.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));
const by = UserId.of('user_ada');

// Everything that can happen to a run after it ended at 8, each at its hour.
const EVENTS = {
  checked: 9,
  'sent back': 10,
  answered: 11,
  'approval answered': 12,
  'passed on': 13,
  followed: 14,
  superseded: 15,
  corrected: 16,
  merged: 17,
} as const;

type Event = keyof typeof EVENTS;

const NAMES = [
  'checked',
  'sent back',
  'answered',
  'approval answered',
  'passed on',
  'followed',
  'superseded',
  'corrected',
  'merged',
] as const satisfies readonly Event[];

// Read just before each event, and at it.
const MOMENTS = [
  7,
  8,
  ...NAMES.flatMap((each) => [EVENTS[each] - 0.5, EVENTS[each]]),
];

const subsets = <T,>(items: readonly T[]): (readonly T[])[] =>
  items.reduce<(readonly T[])[]>(
    (all, item) => [...all, ...all.map((each) => [...each, item])],
    [[]],
  );

const factOf = (events: readonly Event[]) => {
  const has = (event: Event) => events.includes(event);
  let run = RunRecord.empty(RunId.of('run_1'), WORKSPACE).recordEnd(
    endOf({ endedAt: at(8) }),
  );

  if (has('checked')) {
    run = run.recordCheck(checkOf('passed', at(9)));
  }
  if (has('sent back')) {
    run = run.recordAction(PersonAction.of('sent-back', at(10), by));
  }
  if (has('answered')) {
    run = run.recordAction(PersonAction.of('answered', at(11), by));
  }
  if (has('approval answered')) {
    run = run.recordAction(PersonAction.of('approved', at(12), by));
  }
  if (has('passed on')) {
    run = run.passTo(StationPass.of(StationId.of('station_2'), at(13)));
  }
  if (has('superseded')) {
    run = run.supersededByItsTask(at(15));
  }

  // The task opened its pull request before the run ended.
  const pullRequest: RunPullRequest = {
    pullRequest: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
    state: has('merged') ? 'merged' : 'open',
    openedAt: at(6),
    closedAt: has('merged') ? at(17) : null,
  };

  return run.factWith(
    null,
    pullRequest,
    has('followed') ? at(14) : null,
    null,
    null,
    has('corrected') ? at(16) : null,
  );
};

oracleProperty({
  id: 'insights-facts-as-of',
  law: {
    statement:
      'What a run was at a moment is what it would be if nothing had happened to it since: later checks, decisions, answers, passes, runs, corrections and merges are not known yet, and a run that had not ended is not known at all.',
    authority:
      "work-run-outcomes.adapter.spec.ts: 'tells a replay only what was known when the run it replays started'.",
    limits:
      'Not usage, asks, memories and dismissals, which have no moment of their own.',
  },
  owns: [
    'src/contexts/insights/domain/value-objects/run-fact.vo.ts#RunFact.asOf',
    'src/contexts/insights/domain/value-objects/run-fact.vo.ts#pullRequestAsOf',
    'src/contexts/insights/domain/value-objects/run-fact.vo.ts#knownBy',
    'src/contexts/insights/domain/value-objects/run-actions.vo.ts#RunActions.knownBy',
  ],
  histories: subsets(NAMES).flatMap((events) =>
    MOMENTS.map((moment) => ({ events, moment })),
  ),
  label: ({ events, moment }) =>
    `${events.join(', ') || 'ended'}, as of ${moment}`,
  resolve: (history) => history,
  model: ({ events, moment }) => {
    const known = (event: Event) =>
      events.includes(event) && EVENTS[event] <= moment;

    return moment < 8
      ? null
      : {
          checks: known('checked') ? 'passed' : null,
          decided: known('sent back') ? 'sent-back' : null,
          answered: known('answered'),
          approvalAnswered: known('approval answered'),
          passed: known('passed on'),
          followed: known('followed'),
          ending: known('superseded') ? 'superseded' : 'completed',
          corrected: known('corrected'),
          pullRequest: known('merged') ? 'merged' : 'open',
          closed: known('merged'),
        };
  },
  driver: noting(({ events, moment }, observe) => {
    const then = factOf(events)?.asOf(
      new Date(Date.UTC(2026, 8, 30) + moment * 3_600_000),
    );

    observe(
      'fact',
      then
        ? {
            checks: then.checks,
            decided: then.actions.decidingAction?.kind ?? null,
            answered: then.actions.answer !== null,
            approvalAnswered: then.approvalAnsweredAt !== null,
            passed: then.passed !== null,
            followed: then.followedAt !== null,
            ending: then.ending,
            corrected: then.correctedAt !== null,
            pullRequest: then.pullRequest?.state,
            closed: then.pullRequest?.closedAt !== null,
          }
        : null,
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'fact',
      'only what had happened by then',
      seen(observations, 'fact'),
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
      law: 'only what had happened by then',
      history: { enumerated: 1 },
      corrupt: saying('fact', 'nothing'),
    },
  ],
});
