// Where a task goes on its line, and when.
import { oracleProperty } from '@tanstack/oracles';

import { judgedBy, showing } from './task-walk-laws.mjs';
import { reacts, type Visit } from './task-walks';

// Someone asks for changes or comments on the pull request, elsewhere than in review.
const movesToReview = (visit: Visit): boolean =>
  visit.step.kind === 'happening' &&
  (visit.step.which === 'changes-requested' ||
    visit.step.which === 'commented') &&
  reacts(visit) &&
  visit.before.station !== 'code-review';

// A run works on it, and doesn't wait for a person's words.
const busy = ({ before }: Visit): boolean =>
  before.run !== null && before.asks !== 'question';

const makesDeferredMove = ({ step, before, after }: Visit): boolean =>
  step.kind === 'run-ends' &&
  !step.stale &&
  before.run !== null &&
  before.hold === null &&
  before.deferredTo !== null &&
  !(
    step.ending === 'pass' &&
    !before.waits &&
    after.station !== before.station
  );

oracleProperty({
  id: 'work-task-moves',
  law: {
    statement:
      'A task always stands at a station of its line, and counts a revision each time it moves or finishes, and only then. A request for changes or a comment on its pull request moves a task that is not completed to code review at once. While a run works on it that waits for no words of a person, the move is deferred: it is made once that run ends, unless the run passes the task on. On hold it stays where it is, until a person moves it on. A person moves it only as they saw it: not once it has moved on.',
    authority:
      "task.aggregate.spec.ts: 'starts at the first revision and counts each move', 'counts being finished as a move', 'rejects what was decided on a revision it has moved on from', 'defers a move only while it has a current run, and never to where it is', 'is moved by a happening while it has no current run, detaching nothing', 'is moved by a happening, closing the question and detaching its run' and 'is moved where a move was deferred to once its run ends without passing it on'. task.hold.spec.ts: 'cannot be moved by hand or by a reaction while it is on hold'. The generated tests it replaces: 'takes a new revision exactly when it moves or finishes', 'moves at once on a happening unless a run works on it with no question pending', 'keeps its station while it is on hold, unless a person who may end the hold moves it on', 'makes a deferred move when its run ends without passing it on' and 'accepts a hand move only at the revision the person saw'.",
    limits:
      'One task on the delivery line, with at most 50 steps drawn. Each step is judged by what the task showed before it. No task waits for another one, and none is on hold for a chat: a merge ends that hold, as task.chat-hold.spec.ts says. Where a run may pass it on is in task.aggregate.spec.ts, and a merge in work-task-completion.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.placeAt',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.reactTo',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.assertRevision',
    'src/contexts/work/domain/services/reaction-for.ts#ReactionFor.happened',
    'src/contexts/work/application/services/run-routing.service.ts#RunRouting.routed',
  ],
  ...judgedBy({
    states: {
      'it moves to review at once': (visit) =>
        movesToReview(visit) && !busy(visit),
      'its move to review is deferred': (visit) =>
        movesToReview(visit) && busy(visit),
      'a deferred move is made': makesDeferredMove,
      'something asks to move it on hold': ({ step, before }) =>
        step.kind === 'happening' && before.hold !== null,
      'a person moves it as it was before': ({ step, before }) =>
        step.kind === 'move' && step.stale && before.revision > 0,
    },
    walks: [
      {
        name: 'a comment while its run waits for words',
        enters: 'it moves to review at once',
        start: 'implementation',
        steps: [
          { kind: 'turn-kept', stale: false },
          {
            kind: 'happening',
            which: 'commented',
            anchored: false,
            closes: null,
          },
        ],
      },
      {
        name: 'a comment while its run works',
        enters: 'its move to review is deferred',
        start: 'implementation',
        steps: [
          {
            kind: 'happening',
            which: 'commented',
            anchored: false,
            closes: null,
          },
        ],
      },
      {
        name: 'a comment while its run works, which then fails',
        enters: 'a deferred move is made',
        start: 'implementation',
        steps: [
          {
            kind: 'happening',
            which: 'commented',
            anchored: false,
            closes: null,
          },
          { kind: 'run-ends', stale: false, ending: 'failed', pick: 0 },
        ],
      },
      {
        name: 'a comment while it is on hold',
        enters: 'something asks to move it on hold',
        start: 'implementation',
        steps: [
          { kind: 'message', by: 'leon' },
          {
            kind: 'happening',
            which: 'commented',
            anchored: false,
            closes: null,
          },
        ],
      },
      {
        name: 'a person moves it twice as they first saw it',
        enters: 'a person moves it as it was before',
        start: 'backlog',
        steps: [
          { kind: 'move', by: 'leon', to: 'triage', stale: false },
          { kind: 'move', by: 'leon', to: 'spec', stale: true },
        ],
      },
    ],
    laws: [
      {
        law: 'it stands at a station of its line',
        holds: ({ after }) => after.station !== null,
        broken: {
          walk: 'a comment while its run works',
          step: 1,
          shows: (visit) => showing(visit, { station: null }),
        },
      },
      {
        law: 'it counts each move and finish',
        holds: ({ before, after }) =>
          after.revision - before.revision ===
          (after.station !== before.station ||
          (after.finished && !before.finished)
            ? 1
            : 0),
        broken: {
          walk: 'a comment while its run works',
          step: 1,
          shows: (visit) => showing(visit, { revision: 7 }),
        },
      },
      {
        law: 'it moves to review at once while no run works on it',
        holds: (visit) =>
          !movesToReview(visit) ||
          busy(visit) ||
          (visit.after.station === 'code-review' && !visit.after.waits),
        broken: {
          walk: 'a comment while its run waits for words',
          step: 2,
          shows: (visit) => showing(visit, { waits: true }),
        },
      },
      {
        law: 'its move waits for the run that works on it',
        holds: (visit) =>
          !movesToReview(visit) ||
          !busy(visit) ||
          (visit.after.station === visit.before.station &&
            visit.after.deferredTo === 'code-review'),
        broken: {
          walk: 'a comment while its run works',
          step: 1,
          shows: (visit) => showing(visit, { deferredTo: null }),
        },
      },
      {
        law: 'it makes the deferred move once that run ends',
        holds: (visit) =>
          !makesDeferredMove(visit) ||
          (visit.accepted && visit.after.station === visit.before.deferredTo),
        broken: {
          walk: 'a comment while its run works, which then fails',
          step: 2,
          shows: (visit) => ({ ...visit, accepted: false }),
        },
      },
      {
        law: 'it stays where it is on hold',
        holds: ({ step, before, after }) =>
          before.hold === null ||
          after.station === before.station ||
          step.kind === 'move' ||
          step.kind === 'resume',
        broken: {
          walk: 'a comment while it is on hold',
          step: 2,
          shows: (visit) =>
            showing(visit, {
              station: 'code-review',
              revision: visit.before.revision + 1,
            }),
        },
      },
      {
        law: 'a person moves it only as they saw it',
        holds: ({ step, before, accepted }) =>
          step.kind !== 'move' ||
          !step.stale ||
          before.revision === 0 ||
          !accepted,
        broken: {
          walk: 'a person moves it twice as they first saw it',
          step: 2,
          shows: (visit) => ({ ...visit, accepted: true }),
        },
      },
    ],
  }),
});
