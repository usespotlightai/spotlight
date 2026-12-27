import type { AssistSessionStatesPort } from '@assist/application/ports/assist-sessions.port';
import { AssistSessions } from '@assist/application/services/assist-sessions.service';
import { DrizzleAssistSessionRepository } from '@assist/infrastructure/persistence/drizzle/repositories/assist-session.repository';
import { WorkAnswerGrades } from '@change-review/application/services/work-answer-grades.service';
import { QuestionAnswer } from '@change-review/domain/aggregates/question-answer.aggregate';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { QuestionAnswerId } from '@change-review/domain/value-objects/question-answer-id.vo';
import { QuestionId } from '@change-review/domain/value-objects/stack-ids';
import { AssistAnswerGrader } from '@change-review/infrastructure/answers/assist-answer.grader';
import {
  GRADING_PURPOSE,
  gradingKeyOf,
} from '@change-review/infrastructure/assist/assist-rounds';
import { DrizzleChangeStackRepository } from '@change-review/infrastructure/persistence/drizzle/repositories/change-stack.repository';
import { DrizzleQuestionAnswerRepository } from '@change-review/infrastructure/persistence/drizzle/repositories/question-answer.repository';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import {
  JOB_LEASE_MS,
  MAX_JOB_ATTEMPTS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';

const GIVEN = new Date('2026-12-27T10:00:00.000Z');

const LATER = new Date(GIVEN.getTime() + MAX_JOB_ATTEMPTS * JOB_LEASE_MS);

const EVENTS = partial<DomainEventDispatcher>({ dispatch: async () => {} });

let database: TestDatabase;
let context: DrizzleContext;
let answers: DrizzleQuestionAnswerRepository;

// The stack of the answers is gone, so an answer has a grade only when one of its sessions left it.
const given = (id: string, at: Date, person: string) =>
  QuestionAnswer.given({
    id: QuestionAnswerId.of(id),
    stack: {
      id: ChangeStackId.of(`stack of ${id}`),
      workspaceId: WorkspaceId.of('ws_1'),
      taskId: TaskId.of('task_1'),
      teamId: null,
      repository: null,
    },
    question: {
      id: QuestionId.of('c1.l1.q1'),
      question: 'Who signs?',
      answer: 'The member.',
      hunks: [],
    },
    personId: UserId.of(person),
    reply: 'The bot.',
    now: at,
  });

const sessionOf = (
  answer: QuestionAnswer,
  result: { verdict: string; feedback: string } | null,
) =>
  database.db.insert(schema.assistSession).values({
    id: `session of ${answer.id.value}`,
    workspaceId: 'ws_1',
    purpose: GRADING_PURPOSE,
    key: gradingKeyOf(present(answer.orderedRounds[0])),
    basedOnRunId: 'run_1',
    runId: `run of ${answer.id.value}`,
    resultSchema: {},
    status: 'submitted',
    model: 'claude-code/opus',
    result,
    orderedAt: GIVEN,
    settledAt: GIVEN,
    runEndedAt: GIVEN,
  });

const working = (
  statesOf: (sessions: AssistSessions) => AssistSessionStatesPort,
) => {
  const sessions = new AssistSessions(
    new DrizzleAssistSessionRepository(context, EVENTS),
    partial({}),
    partial({}),
    { generate: () => 'unused' },
    { now: () => LATER, sleep: async () => {} },
  );
  const error = vi.fn();
  const report = vi.fn();
  const logger = partial<LoggerPort>({ error, warn: () => undefined });
  const grades = new WorkAnswerGrades(
    answers,
    new DrizzleChangeStackRepository(context, EVENTS),
    new AssistAnswerGrader({
      request: (order) => sessions.request(order),
      stateOf: (session) => statesOf(sessions).stateOf(session),
    }),
    context,
    { now: () => LATER, sleep: async () => {} },
    logger,
    { report },
    telemetryInMemory(),
  );

  return { grades, error, report };
};

beforeAll(async () => {
  database = await openDatabase('unreadable_grading_sessions');
  context = new DrizzleContext(database.db);
  answers = new DrizzleQuestionAnswerRepository(context, EVENTS);
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('an answer whose grading session cannot be read', () => {
  it.each([
    {
      what: 'its row is broken',
      unread: 1,
      statesOf: (sessions: AssistSessions): AssistSessionStatesPort => sessions,
    },
    {
      what: 'the database refuses the query',
      unread: MAX_JOB_ATTEMPTS,
      statesOf: (sessions: AssistSessions): AssistSessionStatesPort => ({
        stateOf: async (session) => {
          if (session.key.startsWith('broken')) {
            await context.db.execute(sql`select 1 / 0`);
          }
          return sessions.stateOf(session);
        },
      }),
    },
  ])(
    'is given up after its last try, and holds up no other answer, when $what',
    async ({ what, unread, statesOf }) => {
      const person = `user: ${what}`;
      const broken = Array.from({
        length: MAX_JOB_ATTEMPTS,
      }).reduce<QuestionAnswer>(
        (answer, _, stops) =>
          answer.leaseJob(new Date(GIVEN.getTime() + stops * JOB_LEASE_MS)),
        given(`broken: ${what}`, GIVEN, person),
      );
      const next = given(
        `next: ${what}`,
        new Date(GIVEN.getTime() + 1),
        `other ${person}`,
      ).leaseJob(GIVEN);
      await answers.add(broken);
      await answers.add(next);
      await sessionOf(broken, null);
      await sessionOf(next, { verdict: 'right', feedback: '' });
      const { grades, error, report } = working(statesOf);

      await grades.processDue();
      await grades.idle();

      expect((await answers.find(broken.id))?.grading).toBe('failed');
      expect((await answers.find(next.id))?.grading).toBe('graded');
      expect(error).toHaveBeenCalledTimes(unread);
      expect(report).toHaveBeenCalledOnce();
    },
  );
});
