// Change stacks and the answers to their questions as the database keeps them: every read builds them again from their rows, and a write on an old version is refused.
import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { QuestionAnswer } from '@change-review/domain/aggregates/question-answer.aggregate';
import { ChangeStackVersionConflictError } from '@change-review/domain/exceptions/change-stack-version-conflict.error';
import { QuestionAnswerVersionConflictError } from '@change-review/domain/exceptions/question-answer-version-conflict.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import type { QuestionAnswerRepository } from '@change-review/domain/repositories/question-answer.repository';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import {
  cohortRows,
  cohortsOf,
  diffOf,
  factRows,
  factsOf,
  fileRows,
  removedOf,
  stageOf,
} from '@change-review/infrastructure/persistence/drizzle/mappers/change-stack.mapper';
import { answerStageOf } from '@change-review/infrastructure/persistence/drizzle/mappers/question-answer.mapper';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const TASK = TaskId.of('task_1');

export const SILENT: LoggerPort = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

// A change of as many files, with one hunk in each: h1 in a.ts, h2 in b.ts. Another `turn` of it wrote other code.
const PATHS = ['a.ts', 'b.ts', 'c.ts', 'd.ts'] as const;

const changeOf = (files: number, turn = 0): Diff =>
  Diff.of(
    PATHS.slice(0, files).map((path, at): DiffFile => ({
      path,
      previousPath: null,
      status: 'modified',
      binary: false,
      hunks: [
        {
          id: HunkId.at(at + 1),
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 1,
          patch: `@@ -1 +1 @@\n-before\n+after in ${path}${turn === 0 ? '' : `, turn ${turn}`}`,
        },
      ],
    })),
  );

// `bound`: the code of h2 took the place of that of h1, so both belong in one layer.
const factsAbout = (diff: Diff, bound: boolean): StackFacts =>
  StackFacts.of({
    hunks: diff.hunks.map((each) => ({
      hunk: each.id,
      path: diff.fileOf(each.id)?.path ?? '',
      fileClass: 'source',
      incidental: false,
      renamed: false,
      moved: false,
      linkable: false,
      defines: [],
      outside: [],
    })),
    links: bound
      ? [
          {
            kind: 'replaces',
            from: HunkId.of('h2'),
            to: HunkId.of('h1'),
            because: ['sign'],
          },
        ]
      : [],
    imports: [],
  });

export const begunStack = (
  id: string,
  now: Date,
  taskStacks: readonly ChangeStack[] = [],
  over: { request?: CheckRequest; bound?: boolean; turn?: number } = {},
): ChangeStack => {
  const diff = changeOf(2, over.turn);

  return ChangeStack.startGeneration({
    id: ChangeStackId.of(id),
    origin: StackOrigin.run(RunId.of(`run_${id}`)),
    taskId: TASK,
    teamOfRun: null,
    trial: false,
    checkouts: 1,
    workspaceId: WorkspaceId.of('ws_1'),
    owner: 'acme',
    repository: 'widgets',
    base: null,
    diff,
    facts: factsAbout(diff, over.bound === true),
    request: over.request ?? null,
    taskStacks,
    now,
  });
};

const throughJson = <T>(rows: T): T => structuredClone(rows);

const stackAgain = (stack: ChangeStack, version: number): ChangeStack =>
  ChangeStack.rehydrate({
    id: stack.id,
    origin: stack.origin,
    taskId: stack.taskId,
    teamId: stack.teamId,
    trial: stack.trial,
    workspaceId: stack.workspaceId,
    owner: stack.owner,
    repository: stack.repository,
    base: stack.base,
    diff: diffOf(throughJson(fileRows(stack.diff.files))),
    facts: factsOf(throughJson(factRows(stack.facts))),
    stage: stageOf({
      state: stack.state,
      failure: stack.failure,
      completedAt: stack.completedAt,
      redrafting: stack.redrafting,
      held: stack.held,
      cohorts: cohortsOf(throughJson(cohortRows(stack.cohorts))),
      removed: removedOf(stack.removed),
    }),
    startedAt: stack.startedAt,
    job: stack.job,
    session: stack.session,
    request: stack.request,
    usage: stack.usage,
    previous: stack.previous,
    problems: stack.problems,
    version,
  });

export interface StoredStacks {
  readonly repository: ChangeStackRepository;
  readonly events: DomainEvent[];
  readonly all: () => readonly ChangeStack[];
}

export const stacksInMemory = (): StoredStacks => {
  const stored = new Map<string, ChangeStack>();
  const events: DomainEvent[] = [];
  const kept = (stack: ChangeStack, version: number) => {
    stored.set(stack.id.value, stackAgain(stack, version));
    events.push(...stack.pullEvents());
  };
  const all = () => [...stored.values()];
  const copy = (each: ChangeStack) => stackAgain(each, each.version);
  // Only what is asked for is built again, which takes most of the time of an oracle.
  const first = (wanted: (stack: ChangeStack) => boolean) => {
    const found = all().find(wanted);

    return found ? copy(found) : null;
  };

  return {
    all,
    events,
    repository: partial<ChangeStackRepository>({
      add: async (stack) => kept(stack, 0),
      save: async (stack) => {
        if (stored.get(stack.id.value)?.version !== stack.version) {
          throw new ChangeStackVersionConflictError(stack.id.value);
        }
        kept(stack, stack.version + 1);
      },
      find: async (id) => first((each) => each.id.equals(id)),
      ofTask: async (taskId) =>
        all()
          .filter((each) => each.taskId?.equals(taskId) ?? false)
          .map(copy),
      inLineWith: async (ids) => {
        const wanted = all().filter((each) =>
          ids.some((id) => id.equals(each.id)),
        );

        return all()
          .filter(
            (each) =>
              wanted.includes(each) ||
              wanted.some(
                (one) => one.taskId !== null && each.taskId?.equals(one.taskId),
              ),
          )
          .map((each) => each.inLine);
      },
      ofIds: async (ids) =>
        all()
          .filter((each) => ids.some((id) => id.equals(each.id)))
          .map(copy),
      ofRun: async (runId) =>
        all()
          .filter((each) => each.runId?.equals(runId) ?? false)
          .map(copy),
      nextDueJob: async (now) =>
        first((each) => each.hasPendingJob && each.job.isDue(now)),
    }),
  };
};

const answerAgain = (
  answer: QuestionAnswer,
  version: number,
): QuestionAnswer => {
  const { grading, reply, verdict, feedback } = answer;

  return QuestionAnswer.rehydrate({
    id: answer.id,
    workspaceId: answer.workspaceId,
    taskId: answer.taskId,
    teamId: answer.teamId,
    stackId: answer.stackId,
    repository: answer.repository,
    questionId: answer.questionId,
    personId: answer.personId,
    asked: answer.asked,
    expected: answer.expected,
    stage: answerStageOf({ grading, reply, verdict, feedback }),
    usage: answer.usage,
    job: answer.job,
    answeredAt: answer.answeredAt,
    version,
  });
};

// The two unique indexes of question_answer.
const takes = (one: QuestionAnswer, other: QuestionAnswer): boolean =>
  !one.id.equals(other.id) &&
  one.personId.equals(other.personId) &&
  one.asked === other.asked &&
  one.expected === other.expected &&
  ((one.stackId.equals(other.stackId) && one.questionId === other.questionId) ||
    (one.taskId !== null &&
      other.taskId?.equals(one.taskId) === true &&
      RepositoryName.same(one.repository, other.repository)));

export interface StoredAnswers {
  readonly repository: QuestionAnswerRepository;
  readonly all: () => readonly QuestionAnswer[];
}

export const answersInMemory = (
  // What another server does just before a write.
  others: () => Promise<void> = async () => undefined,
): StoredAnswers => {
  const stored = new Map<string, QuestionAnswer>();
  const all = () => [...stored.values()];
  const copies = () => all().map((each) => answerAgain(each, each.version));
  const kept = (answer: QuestionAnswer, version: number) => {
    if (all().some((each) => takes(each, answer))) {
      throw new QuestionAnswerVersionConflictError(answer.id.value);
    }
    stored.set(answer.id.value, answerAgain(answer, version));
  };

  return {
    all,
    repository: partial<QuestionAnswerRepository>({
      add: async (answer) => {
        await others();
        kept(answer, 0);
      },
      save: async (answer) => {
        await others();
        if (stored.get(answer.id.value)?.version !== answer.version) {
          throw new QuestionAnswerVersionConflictError(answer.id.value);
        }
        kept(answer, answer.version + 1);
      },
      find: async (id) => copies().find((each) => each.id.equals(id)) ?? null,
      ofTaskBy: async (taskId, personId) =>
        copies().filter(
          (each) =>
            each.personId.equals(personId) &&
            each.taskId?.equals(taskId) === true,
        ),
      ofStackBy: async (stackId, personId) =>
        copies().filter(
          (each) =>
            each.personId.equals(personId) && each.stackId.equals(stackId),
        ),
      nextDueGrading: async (now) =>
        copies().find((each) => each.hasPendingJob && each.job.isDue(now)) ??
        null,
    }),
  };
};
