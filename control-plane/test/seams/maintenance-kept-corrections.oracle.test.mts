// What a correction keeps of the work it is about: the commit it was on, the one that answered it, the run that made it, and whether the team sees it.
//
//   a comment on commit A, then the agent pushes B          // → the pair A, B, for a history check
//   the agent pushes C after that                           // → still A, B
//   the agent pushes to another repository                  // → still waits
//   it counts, then moves to the run that wrote the line    // → both runs are judged again
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionFaultChanged } from '@maintenance/domain/events/correction-fault-changed.event';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

// ---- What is said, and what happens after it ----

const SAID = [
  'a comment on commit A',
  'a comment on a commit nobody knows',
  'a message',
  'a review by an agent',
] as const;

const EVENTS = [
  'the agent pushes B',
  'the agent pushes C',
  'the agent pushes A again',
  'the agent pushes B to another repository',
  'it moves to the run that wrote the line',
  'grouping finds a mistake',
  'grouping finds none',
] as const;

type Event = (typeof EVENTS)[number];

interface History {
  readonly said: (typeof SAID)[number];
  readonly events: readonly Event[];
}

// Grouping reads it once.
const HISTORIES: readonly History[] = orders(EVENTS)
  .filter(
    (events) =>
      events.length <= 5 &&
      !(
        events.includes('grouping finds a mistake') &&
        events.includes('grouping finds none')
      ),
  )
  .flatMap((events) => SAID.map((said) => ({ said, events })));

// ---- The model ----

interface Expected {
  readonly pair: string | null;
  readonly notCheckedAs: string | null;
  readonly run: string;
  // The runs whose work is judged again, in order.
  readonly judged: readonly string[];
  readonly teamSeesIt: boolean;
}

const expectedOf = ({ said, events }: History): Expected => {
  const answer =
    said === 'a comment on commit A'
      ? events.find(
          (each) =>
            each === 'the agent pushes B' || each === 'the agent pushes C',
        )
      : undefined;
  const pair =
    answer === undefined
      ? null
      : answer === 'the agent pushes B'
        ? 'A to B'
        : 'A to C';
  const waiting = {
    'a comment on commit A': 'awaiting-agent-push',
    'a comment on a commit nobody knows': 'unknown-reviewed-commit',
    'a message': 'message',
    'a review by an agent': 'message',
  }[said];
  const moved = events.indexOf('it moves to the run that wrote the line');
  const found = events.indexOf('grouping finds a mistake');
  const judged = (): readonly string[] => {
    if (found < 0) {
      return [];
    }

    if (moved < 0) {
      return ['reviewed'];
    }

    // It counts against the run it is on; when it moves while it counts, that changes for both.
    return moved < found ? ['writer'] : ['reviewed', 'reviewed', 'writer'];
  };

  return {
    pair,
    notCheckedAs: pair === null ? waiting : null,
    run: moved < 0 ? 'reviewed' : 'writer',
    judged: judged(),
    teamSeesIt:
      found >= 0 ||
      (said !== 'a message' && !events.includes('grouping finds none')),
  };
};

// ---- The driver ----

const AT = new Date('2026-12-08T09:00:00.000Z');

const COMMITS = {
  A: 'aaaaaaa1111111',
  B: 'bbbbbbb2222222',
  C: 'ccccccc3333333',
} as const;

const nameOf = (commit: string): string =>
  (['A', 'B', 'C'] as const).find((each) => COMMITS[each] === commit) ?? commit;

const API = Repository.of('acme/api');

const WEB = Repository.of('acme/web');

const MISTAKE = patternClassification({
  key: 'null-check',
  summary: 'Agents forget the null check',
  type: 'codebase',
});

const after = (correction: Correction, event: Event): Correction => {
  switch (event) {
    case 'the agent pushes B':
      return correction.answered(API, COMMITS.B);
    case 'the agent pushes C':
      return correction.answered(API, COMMITS.C);
    case 'the agent pushes A again':
      return correction.answered(API, COMMITS.A);
    case 'the agent pushes B to another repository':
      return correction.answered(WEB, COMMITS.B);
    case 'it moves to the run that wrote the line':
      return correction.attributedTo({
        runId: RunId.of('writer'),
        stationId: StationId.of('station_build'),
      });
    case 'grouping finds a mistake':
      return correction.classifiedAs(MISTAKE);
    case 'grouping finds none':
      return correction.classifiedAs(NOT_A_PATTERN);
  }
};

const kept = ({ said, events }: History): Expected => {
  const comment =
    said === 'a comment on commit A' ||
    said === 'a comment on a commit nobody knows';
  // Each step is saved on its own, and says then which runs are judged again.
  const judged: string[] = [];
  const saved = (correction: Correction): Correction => {
    for (const each of correction.pullEvents()) {
      if (each instanceof CorrectionFaultChanged) {
        judged.push(each.runId.value);
      }
    }

    return correction;
  };
  const correction = events.reduce(
    (before, event) => saved(after(before, event)),
    Correction.noted({
      id: CorrectionId.of('correction_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_review'),
      taskId: TaskId.of('task_1'),
      runId: RunId.of('reviewed'),
      source: comment
        ? 'review-comment'
        : said === 'a message'
          ? 'message'
          : 'agent-review',
      key: 'said:1',
      text: 'This needs a null check',
      place: comment
        ? CorrectionPlace.of({ repository: API, path: 'src/settings.ts' })
        : null,
      pair: null,
      reviewedHead: said === 'a comment on commit A' ? COMMITS.A : null,
      notePosition: null,
      author: UserId.of('user_ada'),
      at: AT,
    }),
  );
  const { pair } = correction;

  return {
    pair: pair && `${nameOf(pair.before)} to ${nameOf(pair.after)}`,
    notCheckedAs: correction.uncheckable,
    run: correction.runId.value,
    judged,
    teamSeesIt: correction.shownToTeam,
  };
};

oracleProperty({
  id: 'maintenance-kept-corrections',
  law: {
    statement:
      'A review comment on a commit pairs that commit with the first other one the agent pushes to the same repository, and keeps that pair. Until then Spotlight says why a history check cannot check it. A correction that moves to another run stops counting against the first and counts against the second, and both are judged again; one that does not count makes neither judged. The team sees every correction that counts, and a review that grouping has yet to read, but a message only once grouping found a mistake in it.',
    authority:
      "correction.aggregate.spec.ts: 'pairs a review comment with the agent’s next push, from the commit the comment was on', 'says why a history check cannot check it', 'for both runs once it moves from one to another', 'goes to the run that wrote what it is about (R8-22)', 'is not shown to the team when it never counted, as a thanks' and 'shows a review grouping has yet to read, so the team may retract it, and hides one that names no mistake once read'.",
    limits:
      'One thing said, at most five things after it, each once, and grouping reads it once. Send-backs, holds, retractions and causes outside the run are in correction.aggregate.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.answered',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.attributedTo',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.uncheckable',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.shownToTeam',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.faultFrom',
    'src/contexts/maintenance/domain/value-objects/correction-pair.vo.ts#CorrectionPair.of',
  ],
  histories: HISTORIES,
  label: ({ said, events }) => [said, ...events].join('; '),
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('kept', kept(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'the commit that answered it, and the run that made the work',
      seen(observations, 'kept'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a comment is paired before the agent pushed',
      law: 'the commit that answered it, and the run that made the work',
      history: { enumerated: 0 },
      corrupt: saying('kept', {
        pair: 'A to B',
        notCheckedAs: null,
        run: 'reviewed',
        judged: [],
        teamSeesIt: true,
      }),
    },
  ],
});
