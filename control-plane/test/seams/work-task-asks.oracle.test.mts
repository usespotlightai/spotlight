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

const MEMBERS: readonly string[] = ['leon', 'maya'];

// The assignee, a member of the team while there is none, and whoever acts on the team while a person has it on hold.
// Who is asked for an approval or a connection can answer too, but not resolve.
const mayActOnIt = (visit: Visit): boolean => {
  const { step, before, approver, connects } = visit;

  if (!before.open || (step.kind !== 'answer' && step.kind !== 'resolve')) {
    return false;
  }

  return (
    before.assignee === step.by ||
    (before.assignee === null && MEMBERS.includes(step.by)) ||
    before.hold !== null ||
    (step.kind === 'answer' && [approver, connects].includes(step.by))
  );
};

oracleProperty({
  id: 'work-task-asks',
  law: {
    statement:
      'What a task asks can be answered and resolved by its assignee, by a member of the team while it has none, and by whoever acts on the team while a person has it on hold. The person whose approval or connection it asks for can answer it too. Their inbox offers it to exactly these people, and only the person an approval names can give it. While a task waits for an approval or a connection, there is someone who can give it.',
    authority:
      "task.approvals.spec.ts: 'lets only the person it was asked of approve it, and anyone dismiss it'. conversation-audience.spec.ts: 'lets only the assignee, the person asked and the team answer', 'lets only the assignee and the team resolve without an answer' and 'lets a person who drives a hold answer and resolve, though they stand nowhere'. task.connections.spec.ts: 'puts the ask to the person whose connection is wanted, and waits on them'. The generated tests it replaces: 'lets a person answer or resolve exactly when the inbox offers it to them' and 'leaves every approval or connection it waits on with a person who can give it'.",
    limits:
      'Two members of the team and a person who acts on it without being one, on one task on the delivery line, with at most 50 steps drawn. Nobody who only sees the team, and no hold for a chat. The inbox offers what the domain tells it here; its own reading of the rows is not checked. What an answer does to a run is in the unit tests.',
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
        law: 'the inbox offers it to whom it is for',
        holds: (visit) =>
          visit.offered === null || visit.offered === mayActOnIt(visit),
        broken: {
          walk: 'a question that a person answers',
          step: 2,
          shows: (visit) => ({ ...visit, offered: false, accepted: false }),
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
