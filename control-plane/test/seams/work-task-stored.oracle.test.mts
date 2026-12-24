// Whatever a task goes through, the repository can load it.
import { oracleProperty } from '@tanstack/oracles';

import { judgedBy } from './task-walk-laws.mjs';

oracleProperty({
  id: 'work-task-stored',
  law: {
    statement:
      'Whatever steps a task goes through, it is in a state that can be loaded again.',
    authority:
      "Task.rehydrate refuses a state that the rules of a task exclude, such as task.hold.spec.ts: 'is not stored running a line run while it is on hold'. The generated test it replaces: 'stays in a state the repository can load back'.",
    limits:
      'The state as the domain holds it, not its rows: the database tests write those. One task on the delivery line, with at most 50 steps drawn.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.rehydrate',
  ],
  ...judgedBy({
    states: {
      'it is on hold with a move to make': ({ after }) =>
        (after.hold?.moveTo ?? null) !== null,
      'it is completed': ({ after }) => after.station === 'completed',
    },
    walks: [
      {
        name: 'a comment while it is on hold',
        enters: 'it is on hold with a move to make',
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
        name: 'a merge',
        enters: 'it is completed',
        start: 'code-review',
        steps: [
          {
            kind: 'happening',
            which: 'merged',
            anchored: false,
            closes: null,
          },
        ],
      },
    ],
    laws: [
      {
        law: 'it can be loaded again',
        holds: ({ loads }) => loads,
        broken: {
          walk: 'a merge',
          step: 1,
          shows: (visit) => ({ ...visit, loads: false }),
        },
      },
    ],
  }),
});
