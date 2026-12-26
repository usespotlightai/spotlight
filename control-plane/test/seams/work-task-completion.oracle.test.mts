// When a task is done: its pull requests merge, and nothing works on it afterwards.
import { oracleProperty } from '@tanstack/oracles';

import { judgedBy, showing } from './task-walk-laws.mjs';
import { comesTooLate, mergeWaits, reacts, type Visit } from './task-walks';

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

// Where the other closed without a merge in the same second, that one counts as the last.
const lastMerges = (visit: Visit): boolean =>
  lastCloses(visit) &&
  visit.step.kind === 'pr-closed' &&
  visit.step.merged &&
  !visit.late;

const lastClosesUnmerged = (visit: Visit): boolean =>
  lastCloses(visit) && !lastMerges(visit);

const reopens = ({ before, after }: Visit): boolean =>
  before.finished && !after.finished;

oracleProperty({
  id: 'work-task-completion',
  law: {
    statement:
      'A merge completes a task that is not on hold at once, even while a run works on it, and lets go of that run. While another pull request of the task is open, the move is held, and the last of them decides. Once that one merges, the held move is made: at once, or deferred for a run, or held by the person who has it on hold. Once it closes without a merge, or the other did so in the same second, which the line has no rule for, the held move is dropped and the task stays where it is. A merge that is told only after another pull request closed without one, later or in the same second, leaves the task where it is, and a run that works on it goes on. A pull request that was told as merged did not close without a merge, whatever is recorded of it afterwards, unless it reopened. A completed task never moves and has no run. A finished one has no run and waits for nobody. A finished task that goes on says once that it is reopened, and no other step says so. A task takes every happening without refusing it.',
    authority:
      "task.aggregate.spec.ts: 'says that it is reopened once, however it goes on, and not while it stays as it was', 'is finished by a happening while its run works, detaching the run', 'is finished by a happening, closing the question and detaching its run', 'holds a move only while one of its pull requests is neither closed nor routed', 'will not be moved out of completed' and 'wants none while it has a current run, a person is asked, or it is finished'. The generated tests it replaces: 'finishes when its pull request merges, even while a run works on it', 'holds the move of a merge while another of its pull requests is still open', 'makes the held move once its last pull request closes', now only for a merge, 'never moves or runs again once it reaches the completed station', 'waits on nobody and runs nothing while it is finished', 'stands at one station of its line, finished whenever that station is completed' and 'reacts to every happening without a refusal'. reaction-for.spec.ts: 'lets the last close decide where closes have no rule, in whatever order they are told' and 'takes the close without a merge for the last one when both have the same time'.",
    limits:
      'One task on the delivery line with up to two pull requests, and at most 50 steps drawn. Each step is judged by what the task showed before it, and a merge also by the times of the closes recorded before it. No merge is told with a time of its own, and one that is told of a pull request the task does not have yet is not remembered for it. A merge that tells of a close the task already acted on is not judged, and a merge on hold only in work-task-moves, which says that the task stays. Of Task.with only the reopening is judged here, not what else it changes.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.with',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.reactTo',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestClosed',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestReopened',
    'src/contexts/work/domain/services/reaction-for.ts#happened',
  ],
  ...judgedBy({
    states: {
      'its pull request merges while a run works': (visit) =>
        merges(visit) && visit.before.run !== null,
      'the move of a merge is held': holdsMerge,
      'its last pull request merges': lastMerges,
      'its last pull request closes without a merge': lastClosesUnmerged,
      'a merge is told after a later close without one': comesTooLate,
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
        name: 'both merge',
        enters: 'its last pull request merges',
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
          { kind: 'pr-closed', repo: 'api', merged: true },
          { kind: 'pr-closed', repo: 'docs', merged: true },
        ],
      },
      {
        name: 'one of two merges and the other closes without a merge',
        enters: 'its last pull request closes without a merge',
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
          { kind: 'pr-closed', repo: 'api', merged: true },
          { kind: 'pr-closed', repo: 'docs', merged: false },
        ],
      },
      {
        name: 'one merges, the other closes later, and only then the merge is told',
        enters: 'a merge is told after a later close without one',
        start: 'implementation',
        steps: [
          { kind: 'pr-opened', repo: 'api' },
          { kind: 'pr-opened', repo: 'docs' },
          { kind: 'pr-closed', repo: 'api', merged: true },
          { kind: 'pr-closed', repo: 'docs', merged: false },
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: 'api',
          },
        ],
      },
      {
        name: 'the other closes in the same second, before the merge is recorded',
        enters: 'a merge is told after a later close without one',
        start: 'implementation',
        steps: [
          { kind: 'pr-opened', repo: 'api' },
          { kind: 'pr-opened', repo: 'docs' },
          { kind: 'pr-closed', repo: 'docs', merged: false },
          { kind: 'pr-closed', repo: 'api', merged: true, sameSecond: true },
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: 'api',
          },
        ],
      },
      {
        name: 'the last merges in the second in which the other closed without a merge',
        enters: 'its last pull request closes without a merge',
        start: 'triage',
        steps: [
          { kind: 'pr-opened', repo: 'api' },
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: 'docs',
          },
          { kind: 'pr-opened', repo: 'docs' },
          { kind: 'pr-closed', repo: 'docs', merged: false },
          { kind: 'pr-closed', repo: 'api', merged: true, sameSecond: true },
        ],
      },
      {
        name: 'one is told as merged, but recorded as closed without a merge, and the other merges',
        enters: 'its pull request merges while a run works',
        start: 'triage',
        steps: [
          { kind: 'pr-opened', repo: 'docs' },
          { kind: 'pr-opened', repo: 'api' },
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: 'docs',
          },
          { kind: 'run-ends', stale: false, ending: 'pass', pick: 0 },
          { kind: 'pr-closed', repo: 'api', merged: true },
          { kind: 'pr-closed', repo: 'docs', merged: false },
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: 'api',
          },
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
        law: 'the held move is made once the last merges',
        holds: (visit) =>
          !lastMerges(visit) ||
          (visit.after.heldTo === null &&
            [
              visit.after.station,
              visit.after.deferredTo,
              visit.after.hold?.moveTo,
            ].includes(visit.before.heldTo)),
        broken: {
          walk: 'both merge',
          step: 5,
          shows: (visit) => showing(visit, { heldTo: 'completed' }),
        },
      },
      {
        law: 'the held move is dropped once the last closes without a merge',
        holds: (visit) =>
          !lastClosesUnmerged(visit) ||
          (visit.after.heldTo === null &&
            visit.after.station === visit.before.station &&
            visit.after.deferredTo === visit.before.deferredTo &&
            visit.after.hold?.moveTo === visit.before.hold?.moveTo),
        broken: {
          walk: 'one of two merges and the other closes without a merge',
          step: 5,
          shows: (visit) => showing(visit, { station: 'completed' }),
        },
      },
      {
        law: 'a merge from before the last close moves nothing',
        holds: (visit) =>
          !comesTooLate(visit) ||
          (visit.after.station === visit.before.station &&
            (visit.before.run === null ||
              visit.after.run === visit.before.run)),
        broken: {
          walk: 'one merges, the other closes later, and only then the merge is told',
          step: 5,
          shows: (visit) => showing(visit, { station: 'completed' }),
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
