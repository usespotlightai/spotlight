// Who can answer what a task asks.
import { oracleProperty } from '@tanstack/oracles';

import { judgedBy } from './task-walk-laws.mjs';
import type { Visit } from './task-walks';

// They approve what the task asks of someone else.
const approvesForAnother = ({ step, approver }: Visit): boolean =>
  step.kind === 'answer' &&
  step.approve &&
  approver !== null &&
  approver !== step.by;

oracleProperty({
  id: 'work-task-asks',
  law: {
    statement:
      'A person can answer or resolve what a task asks exactly when their inbox offers it, except that only the person an approval names can give it. While a task waits for an approval or a connection, there is someone who can give it.',
    authority:
      "task.approvals.spec.ts: 'lets only the person it was asked of approve it, and anyone dismiss it'. task.connections.spec.ts: 'puts the ask to the person whose connection is wanted, and waits on them'. The generated tests it replaces: 'lets a person answer or resolve exactly when the inbox offers it to them' and 'leaves every approval or connection it waits on with a person who can give it'.",
    limits:
      'Two people on the team and one who sees it, on one task on the delivery line, with at most 50 steps drawn. What the inbox offers is what the domain tells it; the pages are not opened. What an answer does to a run is in the unit tests.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.answerAs',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.resolveAs',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.conversantOf',
    'src/contexts/work/domain/services/conversation-audience.ts#ConversationAudience.mayAnswer',
    'src/contexts/work/domain/services/conversation-audience.ts#ConversationAudience.mayResolve',
  ],
  ...judgedBy({
    states: {
      'a person answers what is asked': ({ step, offered }) =>
        step.kind === 'answer' && offered === true,
      'someone else approves': approvesForAnother,
      'it waits for an approval': ({ after }) => after.asks === 'approval',
      'it waits for a connection': ({ after }) => after.asks === 'connection',
    },
    walks: [
      {
        name: 'a question that a person answers',
        enters: 'a person answers what is asked',
        start: 'implementation',
        steps: [
          { kind: 'turn-kept', stale: false },
          { kind: 'answer', by: 'leon', approve: true },
        ],
      },
      {
        name: 'an approval of one person that another gives',
        enters: 'someone else approves',
        start: 'implementation',
        steps: [
          { kind: 'ask-approval', of: 'leon' },
          { kind: 'answer', by: 'maya', approve: true },
        ],
      },
      {
        name: 'an approval',
        enters: 'it waits for an approval',
        start: 'implementation',
        steps: [{ kind: 'ask-approval', of: null }],
      },
      {
        name: 'a connection',
        enters: 'it waits for a connection',
        start: 'implementation',
        steps: [{ kind: 'ask-connection', of: 'maya' }],
      },
    ],
    laws: [
      {
        law: 'a person can answer exactly what their inbox offers',
        holds: (visit) =>
          visit.offered === null ||
          approvesForAnother(visit) ||
          visit.accepted === visit.offered,
        broken: {
          walk: 'a question that a person answers',
          step: 2,
          shows: (visit) => ({ ...visit, accepted: false }),
        },
      },
      {
        law: 'only the person an approval names gives it',
        holds: (visit) => !approvesForAnother(visit) || !visit.accepted,
        broken: {
          walk: 'an approval of one person that another gives',
          step: 2,
          shows: (visit) => ({ ...visit, accepted: true }),
        },
      },
      {
        law: 'someone can give what it waits for',
        holds: ({ givable }) => givable !== false,
        broken: {
          walk: 'a connection',
          step: 1,
          shows: (visit) => ({ ...visit, givable: false }),
        },
      },
    ],
  }),
});
