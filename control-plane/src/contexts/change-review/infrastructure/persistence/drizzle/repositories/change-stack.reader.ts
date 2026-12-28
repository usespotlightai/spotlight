import type {
  ChangeStackDto,
  CheckedStepDto,
  PublicChangeStackDto,
  RemovedLayerDto,
  QuestionAnswerDto,
  StackCheckDto,
  StackCohortDto,
} from '@change-review/application/dto/change-stack.dto';
import type {
  ChangeStackReaderPort,
  ChangeStackSummary,
  StackRepository,
} from '@change-review/application/ports/change-stack-reader.port';
import { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import type { ChangeStackState } from '@change-review/domain/lifecycles/change-stack.lifecycle';
import {
  type AnswerScope,
  type GivenAnswer,
  shownAnswerFor,
} from '@change-review/domain/services/shown-answer';
import {
  newestFirst,
  newestPerRepository,
  type ShownStack,
} from '@change-review/domain/services/shown-stacks';
import {
  type UncheckedFiles,
  uncheckedFilesOf,
} from '@change-review/domain/services/unchecked-files';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import {
  contentKept,
  tallyOf,
} from '@change-review/domain/value-objects/diff.vo';
import { QuestionAnswerId } from '@change-review/domain/value-objects/question-answer-id.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import type { CheckedStep } from '@change-review/domain/value-objects/stack-check.vo';
import type { QuestionId } from '@change-review/domain/value-objects/stack-ids';
import {
  canBeGeneratedAgain,
  type StackFailure,
} from '@change-review/domain/value-objects/stack-progress.vo';
import {
  type StackVisibility,
  visibilityOf,
} from '@change-review/domain/value-objects/stack-visibility.vo';
import { diffOf } from '@change-review/infrastructure/persistence/drizzle/mappers/change-stack.mapper';
import { toStackCheck } from '@change-review/infrastructure/persistence/drizzle/repositories/stack-check.repository';
import type { StoredCohort } from '@change-review/infrastructure/persistence/drizzle/schemas/change-stack.rows';
import { changeStack } from '@change-review/infrastructure/persistence/drizzle/schemas/change-stack.schema';
import { questionAnswer } from '@change-review/infrastructure/persistence/drizzle/schemas/question-answer.schema';
import { stackCheck } from '@change-review/infrastructure/persistence/drizzle/schemas/stack-check.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';

const PROGRESS = {
  state: changeStack.state,
  failure: changeStack.failure,
  waitingSince: changeStack.waitingSince,
  startedAt: changeStack.startedAt,
  completedAt: changeStack.completedAt,
};

const stepOf = (step: CheckedStep): CheckedStepDto => ({
  step: step.step,
  passed: step.passed,
  output: step.output,
  durationMs: step.durationMs,
});

/** Which files have a binary patch, by their place, without reading the patches themselves. */
const WITH_BINARY_PATCH = sql<
  number[]
>`jsonb_path_query_array(${changeStack.binaryPatches}, '$[*].file')`;

const uncheckedIn = ({
  files,
  withBinaryPatch,
}: Pick<ShownRow, 'files' | 'withBinaryPatch'>): UncheckedFiles =>
  uncheckedFilesOf(
    files.map(({ path, modes, binary }, at) => ({
      path,
      ...(modes && { modes }),
      hasContent: contentKept(binary, withBinaryPatch.includes(at)),
    })),
  );

const checkOf = (
  check: StackCheck | null,
  row: Pick<ShownRow, 'files' | 'withBinaryPatch'>,
  now: Date,
): StackCheckDto | null => {
  if (!check) {
    return null;
  }

  const skip = check.skippedAt(now);

  return {
    command: check.request.command,
    status: check.statusAt(now),
    skip: skip && {
      code: skip.code,
      detail: skip.detail,
      attempts: skip.attempts ?? null,
    },
    wholeFailed: check.wholeFailed,
    unchecked: uncheckedIn(row),
    whole: check.outcome?.whole ? stepOf(check.outcome.whole) : null,
    layers: check.outcome?.layers.map(stepOf) ?? [],
  };
};

const SHOWN = {
  id: changeStack.id,
  trial: changeStack.trial,
  taskId: changeStack.taskId,
  runId: changeStack.runId,
  pushedHead: changeStack.pushedHead,
  pushedBy: changeStack.pushedBy,
  repositoryOwner: changeStack.repositoryOwner,
  repository: changeStack.repository,
  files: changeStack.files,
  withBinaryPatch: WITH_BINARY_PATCH,
  cohorts: changeStack.cohorts,
  removedLayers: changeStack.removedLayers,
  ...PROGRESS,
};

const shownOf = (row: {
  readonly id: string;
  readonly startedAt: Date;
  readonly repository: string | null;
  readonly state: ChangeStackState;
  readonly failure: StackFailure | null;
}): ShownStack => ({
  id: row.id,
  startedAt: row.startedAt,
  repository: RepositoryName.optional(row.repository),
  state: row.state,
  failure: row.failure,
});

const idIn = (stacks: readonly ShownStack[]) =>
  inArray(
    changeStack.id,
    stacks.map((each) => each.id),
  );

type ShownRow = Pick<
  typeof changeStack.$inferSelect,
  Exclude<keyof typeof SHOWN, 'withBinaryPatch'>
> & { readonly withBinaryPatch: readonly number[] };

const ANSWER = {
  id: questionAnswer.id,
  stackId: questionAnswer.stackId,
  taskId: questionAnswer.taskId,
  repository: questionAnswer.repository,
  asked: questionAnswer.asked,
  expected: questionAnswer.expected,
  reply: questionAnswer.reply,
  grading: questionAnswer.grading,
  verdict: questionAnswer.verdict,
  feedback: questionAnswer.feedback,
  answeredAt: questionAnswer.answeredAt,
};

type AnswerRow = {
  [K in keyof typeof ANSWER]: (typeof questionAnswer.$inferSelect)[K];
};

interface StackScope {
  readonly id: string;
  readonly taskId: string | null;
  readonly repository: string | null;
}

type StoredLayer = StoredCohort['layers'][number];

const outlinedLayerOf = (layer: StoredLayer) => ({
  id: layer.id,
  title: layer.title,
  summary: layer.summary,
  dependsOn: layer.dependsOn.map((each) => ({
    layer: each.layer,
    because: each.because,
  })),
  hunks: layer.hunks.map((each) => ({ hunk: each.hunk })),
  notes: layer.notes.map((each) => ({ path: each.path, note: each.note })),
});

const outlinedCohortOf = <L>(
  cohort: StoredCohort,
  layerOf: (layer: StoredLayer) => L,
) => ({
  id: cohort.id,
  kind: cohort.kind,
  title: cohort.title,
  intent: cohort.intent,
  layers: cohort.layers.map(layerOf),
});

type StoredQuestion = NonNullable<StoredLayer['questions']>[number];

const revisionOf = (layer: StoredLayer) =>
  layer.revision
    ? {
        status: layer.revision.status,
        previous: layer.revision.previous ?? null,
      }
    : null;

const removedOf = (row: ShownRow): RemovedLayerDto[] =>
  row.removedLayers.map((each) => ({
    previous: each.previous,
    cohort: each.cohort,
    title: each.title,
  }));

const publicCohortsOf = (cohorts: readonly StoredCohort[]) =>
  cohorts.map((cohort) =>
    outlinedCohortOf(cohort, (layer) => ({
      ...outlinedLayerOf(layer),
      questions: (layer.questions ?? []).map((each) => ({
        id: each.id,
        question: each.question,
        hunks: each.hunks,
      })),
      revision: revisionOf(layer),
    })),
  );

const publicFilesOf = (files: ShownRow['files']) =>
  files.map((file) => ({
    path: file.path,
    previousPath: file.previousPath,
    status: file.status,
    binary: file.binary,
    hunks: file.hunks.map((hunk) => ({
      id: hunk.id,
      oldStart: hunk.oldStart,
      oldLines: hunk.oldLines,
      newStart: hunk.newStart,
      newLines: hunk.newLines,
      patch: hunk.patch,
    })),
  }));

const hasRepository = (
  row: ShownRow,
): row is ShownRow & { readonly repository: string } => row.repository !== null;

const publicStackOf = (
  row: ShownRow & { readonly repository: string },
): PublicChangeStackDto => ({
  id: row.id,
  repository: `${row.repositoryOwner}/${row.repository}`,
  state: row.state,
  failure: row.failure,
  files: publicFilesOf(row.files),
  cohorts: publicCohortsOf(row.cohorts),
  removed: removedOf(row),
});

const cohortDtosOf = (
  cohorts: readonly StoredCohort[],
  answered: (question: StoredQuestion) => QuestionAnswerDto | null,
): StackCohortDto[] =>
  cohorts.map((cohort) =>
    outlinedCohortOf(cohort, (layer) => ({
      ...outlinedLayerOf(layer),
      questions: (layer.questions ?? []).map((each) => ({
        id: each.id,
        question: each.question,
        hunks: each.hunks,
        answered: answered(each),
      })),
      revision: revisionOf(layer),
    })),
  );

const scopeOf = (stack: StackScope): AnswerScope => ({
  stackId: ChangeStackId.of(stack.id),
  taskId: nonEmpty(stack.taskId) ? TaskId.of(stack.taskId) : null,
  repository: nonEmpty(stack.repository)
    ? RepositoryName.of(stack.repository)
    : null,
});

const givenOf = (row: AnswerRow): GivenAnswer => ({
  ...scopeOf({
    id: row.stackId,
    taskId: row.taskId,
    repository: row.repository,
  }),
  id: QuestionAnswerId.of(row.id),
  asked: row.asked,
  expected: row.expected,
  reply: row.reply,
  grading: row.grading,
  verdict: row.verdict,
  feedback: row.feedback,
  answeredAt: row.answeredAt,
});

const answeredFrom =
  (rows: readonly AnswerRow[], stack: StackScope) =>
  (question: StoredQuestion): QuestionAnswerDto | null => {
    const shown = shownAnswerFor(question, scopeOf(stack), rows.map(givenOf));

    return shown && { questionId: question.id, ...shown };
  };

const inScopeOf = (stacks: readonly StackScope[]) => {
  const tasks = [
    ...new Set(
      stacks.flatMap((stack) => (nonEmpty(stack.taskId) ? [stack.taskId] : [])),
    ),
  ];

  return or(
    inArray(
      questionAnswer.stackId,
      stacks.map((stack) => stack.id),
    ),
    tasks.length > 0 ? inArray(questionAnswer.taskId, tasks) : undefined,
  );
};

const publicStacksOf = (rows: readonly ShownRow[]): PublicChangeStackDto[] =>
  rows.every(hasRepository) ? rows.map(publicStackOf) : [];

@Injectable()
export class DrizzleChangeStackReader implements ChangeStackReaderPort {
  constructor(private readonly context: DrizzleContext) {}

  async latestForTask(
    taskId: TaskId,
    now: Date,
  ): Promise<ChangeStackSummary | null> {
    const latest = firstOf(
      await this.summariesOf(
        (await this.shownStacksOf(taskId)).slice(0, 1),
        now,
      ),
    );

    return latest ?? null;
  }

  async latestPerRepository(
    taskId: TaskId,
    now: Date,
  ): Promise<ChangeStackSummary[]> {
    return this.summariesOf(await this.latestStacksOf(taskId), now);
  }

  /** The task's stacks, newest first, without their diffs: a task can have many, and few of them are shown. */
  private async shownStacksOf(taskId: TaskId): Promise<ShownStack[]> {
    const rows = await this.context.db
      .select({
        id: changeStack.id,
        startedAt: changeStack.startedAt,
        repository: changeStack.repository,
        state: changeStack.state,
        failure: changeStack.failure,
      })
      .from(changeStack)
      .where(eq(changeStack.taskId, taskId.value));

    return newestFirst(rows.map(shownOf), (each) => each);
  }

  private async latestStacksOf(taskId: TaskId): Promise<ShownStack[]> {
    return newestPerRepository(
      await this.shownStacksOf(taskId),
      (each) => each,
    );
  }

  private async summariesOf(
    stacks: readonly ShownStack[],
    now: Date,
  ): Promise<ChangeStackSummary[]> {
    if (stacks.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select({
        id: changeStack.id,
        runId: changeStack.runId,
        repository: changeStack.repository,
        cohorts: changeStack.cohorts,
        files: changeStack.files,
        withBinaryPatch: WITH_BINARY_PATCH,
        ...PROGRESS,
      })
      .from(changeStack)
      .where(idIn(stacks))
      .orderBy(desc(changeStack.startedAt), desc(changeStack.id));

    return Promise.all(
      rows.map(async (row): Promise<ChangeStackSummary> => {
        const tally = tallyOf(diffOf(row.files).files);

        return {
          id: row.id,
          runId: row.runId,
          repository: row.repository,
          state: row.state,
          failure: row.failure,
          cohorts: row.cohorts.map((cohort) =>
            outlinedCohortOf(cohort, outlinedLayerOf),
          ),
          check: checkOf(
            StackCheck.latestOf(await this.checksOf([row.id])),
            row,
            now,
          ),
          added: tally.added,
          removed: tally.removed,
        };
      }),
    );
  }

  async ofId(
    stackId: ChangeStackId,
    viewerId: UserId,
    now: Date,
  ): Promise<ChangeStackDto | null> {
    const rows = await this.context.db
      .select(SHOWN)
      .from(changeStack)
      .where(eq(changeStack.id, stackId.value));

    return firstOf(await this.shown(rows, viewerId, now)) ?? null;
  }

  async ofRun(
    runId: RunId,
    viewerId: UserId,
    now: Date,
  ): Promise<ChangeStackDto[]> {
    return this.shown(await this.rowsOfRun(runId), viewerId, now);
  }

  async ofTask(
    taskId: TaskId,
    viewerId: UserId,
    now: Date,
  ): Promise<ChangeStackDto[]> {
    return this.shown(await this.rowsOfTask(taskId), viewerId, now);
  }

  async publicOfRun(runId: RunId): Promise<PublicChangeStackDto[]> {
    return publicStacksOf(await this.rowsOfRun(runId));
  }

  async publicOfTask(taskId: TaskId): Promise<PublicChangeStackDto[]> {
    return publicStacksOf(await this.rowsOfTask(taskId));
  }

  private async rowsOfRun(runId: RunId): Promise<ShownRow[]> {
    const rows = await this.context.db
      .select(SHOWN)
      .from(changeStack)
      .where(eq(changeStack.runId, runId.value));

    return newestPerRepository(rows, shownOf).reverse();
  }

  private async rowsOfTask(taskId: TaskId): Promise<ShownRow[]> {
    const latest = await this.latestStacksOf(taskId);

    return latest.length > 0
      ? this.context.db
          .select(SHOWN)
          .from(changeStack)
          .where(idIn(latest))
          .orderBy(changeStack.startedAt, changeStack.id)
      : [];
  }

  private async shown(
    rows: readonly ShownRow[],
    viewerId: UserId,
    now: Date,
  ): Promise<ChangeStackDto[]> {
    const answers =
      rows.length > 0
        ? await this.context.db
            .select(ANSWER)
            .from(questionAnswer)
            .where(
              and(inScopeOf(rows), eq(questionAnswer.personId, viewerId.value)),
            )
        : [];

    const checks = await this.checksOf(rows.map((row) => row.id));

    return rows.map((row) => ({
      id: row.id,
      repository: row.repository,
      state: row.state,
      failure: row.failure,
      startedAt: row.startedAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
      files: row.files,
      cohorts: cohortDtosOf(row.cohorts, answeredFrom(answers, row)),
      removed: removedOf(row),
      check: checkOf(
        StackCheck.latestOf(
          checks.filter((each) => each.stackId.value === row.id),
        ),
        row,
        now,
      ),
      runId: row.runId,
      push: nonEmpty(row.pushedHead)
        ? { head: row.pushedHead, pushedBy: row.pushedBy }
        : null,
      waitsFor: null,
      awaitingDraftSince:
        row.state === 'generating'
          ? (row.waitingSince?.toISOString() ?? null)
          : null,
      canGenerateAgain: canBeGeneratedAgain(row),
    }));
  }

  async visibilityOf(stackId: ChangeStackId): Promise<StackVisibility | null> {
    const stack = firstOf(
      await this.context.db
        .select({ taskId: changeStack.taskId, runId: changeStack.runId })
        .from(changeStack)
        .where(eq(changeStack.id, stackId.value))
        .limit(1),
    );

    return stack
      ? visibilityOf({
          taskId: nonEmpty(stack.taskId) ? TaskId.of(stack.taskId) : null,
          runId: nonEmpty(stack.runId) ? RunId.of(stack.runId) : null,
        })
      : null;
  }

  async repositoryOf(stackId: ChangeStackId): Promise<StackRepository | null> {
    const stack = firstOf(
      await this.context.db
        .select({ repository: changeStack.repository })
        .from(changeStack)
        .where(eq(changeStack.id, stackId.value))
        .limit(1),
    );

    return stack ?? null;
  }

  async answerOf(
    stackId: ChangeStackId,
    questionId: QuestionId,
    viewerId: UserId,
  ): Promise<QuestionAnswerDto | null> {
    const stack = firstOf(
      await this.context.db
        .select({
          id: changeStack.id,
          taskId: changeStack.taskId,
          repository: changeStack.repository,
          cohorts: changeStack.cohorts,
        })
        .from(changeStack)
        .where(eq(changeStack.id, stackId.value))
        .limit(1),
    );
    const question = stack?.cohorts
      .flatMap((cohort) => cohort.layers)
      .flatMap((layer) => layer.questions ?? [])
      .find((each) => each.id === questionId);

    if (!stack || !question) {
      return null;
    }

    const answers = await this.context.db
      .select(ANSWER)
      .from(questionAnswer)
      .where(
        and(inScopeOf([stack]), eq(questionAnswer.personId, viewerId.value)),
      );

    return answeredFrom(answers, stack)(question);
  }

  private async checksOf(
    stackIds: readonly string[],
  ): Promise<readonly StackCheck[]> {
    if (stackIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(stackCheck)
      .where(inArray(stackCheck.stackId, [...stackIds]));

    return rows.map(toStackCheck);
  }
}
