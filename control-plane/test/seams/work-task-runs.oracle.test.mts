// Which run works on a task, whatever runs, people and its line do.
import { oracleProperty } from '@tanstack/oracles';

import { judgedBy, showing } from './task-walk-laws.mjs';
import type { Visit } from './task-walks';

const lostRun = ({ before, after }: Visit): string | null =>
  before.run === after.run ? null : before.run;

const endedItself = ({ step }: Visit): boolean =>
  (step.kind === 'run-ends' && !step.stale) || step.kind === 'run-dropped';

const reports = ({ step }: Visit): boolean =>
  step.kind === 'run-ends' || step.kind === 'turn-kept';

const ofAnotherRun = ({ step }: Visit): boolean =>
  (step.kind === 'run-ends' || step.kind === 'turn-kept') && step.stale;

oracleProperty({
  id: 'work-task-runs',
  law: {
    statement:
      'One run at a time works on a task. The next one is assigned only once that one ended or was let go, and a run that is let go before it ended is told so. A task keeps the revision that its run was assigned at. Only its own run can hand it over or put a question to a person, and it always can. A deleted task lets go of its run.',
    authority:
      "task.aggregate.spec.ts: 'detaches its current run when moved by hand', 'detaches its current run when deleted' and 'is finished only by its current run'. The generated tests it replaces: 'takes a new run only once the run before it has ended or been let go', 'never lets go of a run without telling it, unless that run ended itself', 'keeps the revision its current run was dispatched at', 'lets only its current run route it, and routes every ending of that run' and 'lets go of its run when it is deleted'.",
    limits:
      'One task on the delivery line, with at most 50 steps drawn. Each step is judged by what the task showed before it. An old run is judged only while the task has another. Which station wants a run is in task.aggregate.spec.ts.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.assignRun',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.dropUnstartedRun',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.deleted',
    'src/contexts/work/application/services/run-routing.service.ts#RunRouting.routed',
  ],
  ...judgedBy({
    states: {
      'another run takes over': ({ before, assigned }) =>
        before.run !== null && assigned.length > 0,
      'an old run hands over': (visit) =>
        ofAnotherRun(visit) && visit.before.run !== null,
      'a task is deleted while its run works': ({ step, before }) =>
        step.kind === 'delete' && before.run !== null,
    },
    walks: [
      {
        name: 'its run passes it on',
        enters: 'another run takes over',
        start: 'implementation',
        steps: [{ kind: 'run-ends', stale: false, ending: 'pass', pick: 0 }],
      },
      {
        name: 'an old run hands over, then its own',
        enters: 'an old run hands over',
        start: 'implementation',
        steps: [
          { kind: 'run-ends', stale: true, ending: 'review', pick: 0 },
          { kind: 'run-ends', stale: false, ending: 'review', pick: 0 },
        ],
      },
      {
        name: 'it is deleted while its run works',
        enters: 'a task is deleted while its run works',
        start: 'implementation',
        steps: [],
        deleted: true,
      },
    ],
    laws: [
      {
        law: 'one run at a time',
        holds: (visit) =>
          visit.assigned.length === 0 ||
          (visit.assigned.length === 1 &&
            (visit.before.run === null ||
              visit.letGo.includes(visit.before.run) ||
              endedItself(visit))),
        broken: {
          walk: 'its run passes it on',
          step: 1,
          shows: (visit) => ({ ...visit, assigned: ['run_2', 'run_3'] }),
        },
      },
      {
        law: 'a run that is let go is told',
        holds: (visit) => {
          const lost = lostRun(visit);

          return (
            lost === null || visit.letGo.includes(lost) || endedItself(visit)
          );
        },
        broken: {
          walk: 'it is deleted while its run works',
          step: 1,
          shows: (visit) => ({ ...visit, letGo: [] }),
        },
      },
      {
        law: 'the run works at the revision it was assigned at',
        holds: ({ after, assignedAt }) =>
          after.run === null || after.revision === assignedAt,
        broken: {
          walk: 'its run passes it on',
          step: 1,
          shows: (visit) => ({ ...visit, assignedAt: 0 }),
        },
      },
      {
        law: 'only its own run hands it over',
        holds: ({ step, before, after, accepted }) =>
          !(
            (step.kind === 'run-ends' || step.kind === 'turn-kept') &&
            step.stale
          ) ||
          before.run === null ||
          !accepted ||
          (after.station === before.station &&
            after.notes === before.notes &&
            after.revision === before.revision &&
            after.run === before.run),
        broken: {
          walk: 'an old run hands over, then its own',
          step: 1,
          shows: (visit) => ({
            ...showing(visit, { notes: visit.before.notes + 1 }),
            accepted: true,
          }),
        },
      },
      {
        law: 'its own run always can',
        holds: (visit) =>
          !reports(visit) ||
          ofAnotherRun(visit) ||
          visit.before.run === null ||
          visit.accepted,
        broken: {
          walk: 'an old run hands over, then its own',
          step: 2,
          shows: (visit) => ({ ...visit, accepted: false }),
        },
      },
      {
        law: 'a deleted task has no run',
        holds: ({ step, after, toldDeleted }) =>
          step.kind !== 'delete' || (after.run === null && toldDeleted),
        broken: {
          walk: 'it is deleted while its run works',
          step: 1,
          shows: (visit) => ({ ...visit, toldDeleted: false }),
        },
      },
    ],
  }),
});
