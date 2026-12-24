// When a task is done: its pull requests merge, and nothing works on it afterwards.
import { oracleProperty } from '@tanstack/oracles';

import { judgedBy, showing } from './task-walk-laws.mjs';
import { mergeWaits, reacts, type Visit } from './task-walks';

const merges = (visit: Visit): boolean =>
  visit.step.kind === 'happening' &&
  visit.step.which === 'merged' &&
  reacts(visit);

const holdsMerge = (visit: Visit): boolean =>
  mergeWaits(visit) &&
  visit.before.station !== 'completed' &&
  visit.before.hold === null;

const lastCloses = ({ step, before, after }: Visit): boolean =>
  step.kind === 'pr-closed' &&
  before.heldTo !== null &&
  after.pullRequests.every((each) => each.settled);

const reopens = ({ before, after }: Visit): boolean =>
  before.finished && !after.finished;

oracleProperty({
  id: 'work-task-completion',
  law: {
    statement:
      'A merge completes a task that is not on hold at once, even while a run works on it, and lets go of that run. While another pull request of the task is open, the move is held, and it is made once the last of them closes: at once, or deferred for a run, or held by the person who has it on hold. A completed task never moves and has no run. A finished one has no run and waits for nobody. A finished task that goes on says once that it is reopened, and no other step says so. A task takes every happening without refusing it.',
    authority:
      "task.aggregate.spec.ts: 'says that it is reopened once, however it goes on, and not while it stays as it was', 'is finished by a happening while its run works, detaching the run', 'is finished by a happening, closing the question and detaching its run', 'holds a move only while one of its pull requests is neither closed nor routed', 'will not be moved out of completed' and 'wants none while it has a current run, a person is asked, or it is finished'. The generated tests it replaces: 'finishes when its pull request merges, even while a run works on it', 'holds the move of a merge while another of its pull requests is still open', 'makes the held move once its last pull request closes', 'never moves or runs again once it reaches the completed station', 'waits on nobody and runs nothing while it is finished', 'stands at one station of its line, finished whenever that station is completed' and 'reacts to every happening without a refusal'.",
    limits:
      'One task on the delivery line with up to two pull requests, and at most 50 steps drawn. Each step is judged by what the task showed before it. A merge that tells of a close the task already acted on is not judged, and a merge on hold only in work-task-moves, which says that the task stays. Of Task.with only the reopening is judged here, not what else it changes.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.with',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.reactTo',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestClosed',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestReopened',
    'src/contexts/work/domain/services/reaction-for.ts#ReactionFor.happened',
  ],
  ...judgedBy({
    states: {
      'its pull request merges while a run works': (visit) =>
        merges(visit) && visit.before.run !== null,
      'the move of a merge is held': holdsMerge,
      'its last pull request closes': lastCloses,
      'a finished task goes on': reopens,
      'something happens once it is completed': ({ step, before }) =>
        step.kind === 'happening' && before.station === 'completed',
    },
    walks: [
      {
        name: 'its pull request merges, then someone comments',
        enters: 'its pull request merges while a run works',
        start: 'implementation',
        steps: [
          { kind: 'pr-opened', repo: 'api' },
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: 'api',
          },
          {
            kind: 'happening',
            which: 'commented',
            anchored: false,
            closes: null,
          },
        ],
      },
      {
        name: 'one of two merges',
        enters: 'the move of a merge is held',
        start: 'implementation',
        steps: [
          { kind: 'pr-opened', repo: 'api' },
          { kind: 'pr-opened', repo: 'docs' },
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: 'api',
          },
        ],
      },
      {
        name: 'one of two merges and the other closes',
        enters: 'its last pull request closes',
        start: 'implementation',
        steps: [
          { kind: 'pr-opened', repo: 'api' },
          { kind: 'pr-opened', repo: 'docs' },
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: 'api',
          },
          { kind: 'pr-closed', repo: 'api' },
          { kind: 'pr-closed', repo: 'docs' },
        ],
      },
      {
        name: 'finished, then a person writes',
        enters: 'a finished task goes on',
        start: 'code-review',
        steps: [
          { kind: 'pr-opened', repo: 'api' },
          { kind: 'run-ends', stale: false, ending: 'done', pick: 0 },
          { kind: 'message', by: 'leon' },
        ],
      },
      {
        name: 'a merge, then checks fail',
        enters: 'something happens once it is completed',
        start: 'code-review',
        steps: [
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: null,
          },
          {
            kind: 'happening',
            which: 'checks-failed',
            anchored: false,
            closes: null,
          },
        ],
      },
    ],
    laws: [
      {
        law: 'a merge completes it',
        holds: (visit) =>
          !merges(visit) ||
          (visit.accepted &&
            visit.after.station === 'completed' &&
            visit.after.finished &&
            visit.after.run === null &&
            !visit.after.waits &&
            (visit.before.run === null ||
              visit.letGo.includes(visit.before.run))),
        broken: {
          walk: 'its pull request merges, then someone comments',
          step: 2,
          shows: (visit) => ({ ...visit, letGo: [] }),
        },
      },
      {
        law: 'the move waits for its other pull request',
        holds: (visit) =>
          !holdsMerge(visit) ||
          (visit.after.station === visit.before.station &&
            visit.after.heldTo === 'completed'),
        broken: {
          walk: 'one of two merges',
          step: 3,
          shows: (visit) => showing(visit, { heldTo: null }),
        },
      },
      {
        law: 'the held move is made once the last closes',
        holds: (visit) =>
          !lastCloses(visit) ||
          (visit.after.heldTo === null &&
            [
              visit.after.station,
              visit.after.deferredTo,
              visit.after.hold?.moveTo,
            ].includes(visit.before.heldTo)),
        broken: {
          walk: 'one of two merges and the other closes',
          step: 5,
          shows: (visit) => showing(visit, { heldTo: 'completed' }),
        },
      },
      {
        law: 'a completed task stays so',
        holds: ({ before, after, assigned }) =>
          before.station !== 'completed' ||
          (after.station === 'completed' &&
            after.run === null &&
            assigned.length === 0),
        broken: {
          walk: 'its pull request merges, then someone comments',
          step: 3,
          shows: (visit) => ({ ...visit, assigned: ['run_9'] }),
        },
      },
      {
        law: 'a completed task is finished',
        holds: ({ after }) => after.station !== 'completed' || after.finished,
        broken: {
          walk: 'its pull request merges, then someone comments',
          step: 3,
          shows: (visit) => showing(visit, { finished: false }),
        },
      },
      {
        law: 'a finished task has no run and waits for nobody',
        holds: ({ after }) =>
          !after.finished || (after.run === null && !after.waits),
        broken: {
          walk: 'its pull request merges, then someone comments',
          step: 3,
          shows: (visit) => showing(visit, { waits: true }),
        },
      },
      {
        law: 'it says once that it is reopened',
        holds: (visit) => visit.toldReopened === (reopens(visit) ? 1 : 0),
        broken: {
          walk: 'finished, then a person writes',
          step: 3,
          shows: (visit) => ({ ...visit, toldReopened: 0 }),
        },
      },
      {
        law: 'it takes whatever happens',
        holds: ({ step, accepted }) => step.kind !== 'happening' || accepted,
        broken: {
          walk: 'a merge, then checks fail',
          step: 2,
          shows: (visit) => ({ ...visit, accepted: false }),
        },
      },
    ],
  }),
});
