import type { ChangeStackStage } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { ChangeStackState } from '@change-review/domain/lifecycles/change-stack.lifecycle';
import type { DiffFacts } from '@change-review/domain/services/diff-facts';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import type {
  CheckEntry,
  CheckedStep,
  StepId,
} from '@change-review/domain/value-objects/stack-check.vo';
import { WHOLE_STEP } from '@change-review/domain/value-objects/stack-check.vo';
import type {
  LayerRevision,
  RemovedLayer,
  StackCohort,
} from '@change-review/domain/value-objects/stack-cohort.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import {
  CohortId,
  HunkId,
  LayerId,
  QuestionId,
} from '@change-review/domain/value-objects/stack-ids';
import type { StackFailure } from '@change-review/domain/value-objects/stack-progress.vo';
import type {
  StoredBinaryPatch,
  StoredCohort,
  StoredFacts,
  StoredFile,
  StoredRemovedLayer,
  StoredStep,
} from '@change-review/infrastructure/persistence/drizzle/schemas/change-stack.rows';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const stepOf = (raw: string): StepId =>
  raw === WHOLE_STEP ? WHOLE_STEP : LayerId.of(raw);

export const checkedStepOf = (stored: StoredStep): CheckedStep => ({
  step: stepOf(stored.step),
  passed: stored.passed,
  output: stored.output,
  durationMs: stored.durationMs,
});

export const entryOf = (stored: {
  hunk: string;
  layer: string;
}): CheckEntry => ({
  hunk: HunkId.of(stored.hunk),
  layer: LayerId.of(stored.layer),
});

export const diffOf = (
  files: readonly StoredFile[],
  binaryPatches: readonly StoredBinaryPatch[] = [],
): Diff => {
  if (files.length === 0) {
    return Diff.unread();
  }

  const patches = new Map(
    binaryPatches.map((each) => [each.file, each.patch] as const),
  );

  return Diff.of(
    files.map((file, at) => {
      const binaryPatch = patches.get(at);

      return {
        path: file.path,
        previousPath: file.previousPath,
        status: file.status,
        binary: file.binary,
        ...(file.modes && { modes: file.modes }),
        ...(nonEmpty(binaryPatch) && { binaryPatch }),
        hunks: file.hunks.map((hunk) => ({ ...hunk, id: HunkId.of(hunk.id) })),
      };
    }),
  );
};

export const factsOf = (stored: StoredFacts): StackFacts =>
  StackFacts.of({
    hunks: stored.hunks.map((each) => ({
      ...each,
      hunk: HunkId.of(each.hunk),
    })),
    links: stored.links.map((each) => ({
      ...each,
      from: HunkId.of(each.from),
      to: HunkId.of(each.to),
    })),
    imports: stored.imports.map((each) => ({ ...each })),
  });

const revisionOf = (
  stored: NonNullable<StoredCohort['layers'][number]['revision']>,
): LayerRevision => {
  if (stored.status === 'added') {
    return { status: 'added' };
  }
  if (typeof stored.previous !== 'string' || stored.previous === '') {
    throw new InconsistentStateError(
      'change stack',
      `has a layer ${stored.status} without the layer it follows`,
    );
  }

  return { status: stored.status, previous: LayerId.of(stored.previous) };
};

export const removedOf = (
  stored: readonly StoredRemovedLayer[],
): RemovedLayer[] =>
  stored.map((each) => ({
    previous: LayerId.of(each.previous),
    cohort: each.cohort,
    title: each.title,
  }));

export const cohortsOf = (
  stored: readonly StoredCohort[],
): readonly StackCohort[] =>
  stored.map((cohort) => ({
    id: CohortId.of(cohort.id),
    kind: cohort.kind,
    title: cohort.title,
    intent: cohort.intent,
    joinedBecause: cohort.joinedBecause,
    layers: cohort.layers.map((layer) => ({
      id: LayerId.of(layer.id),
      title: layer.title,
      summary: layer.summary,
      dependsOn: layer.dependsOn.map((each) => ({
        layer: LayerId.of(each.layer),
        because: [...each.because],
      })),
      hunks: layer.hunks.map((entry) => ({ hunk: HunkId.of(entry.hunk) })),
      notes: layer.notes.map((note) => ({ ...note })),
      questions: (layer.questions ?? []).map((each) => ({
        id: QuestionId.of(each.id),
        question: each.question,
        answer: each.answer,
        hunks: each.hunks.map((hunk) => HunkId.of(hunk)),
      })),
      revision: layer.revision ? revisionOf(layer.revision) : null,
    })),
  }));

const inconsistentStack = (problem: string): InconsistentStateError =>
  new InconsistentStateError('change stack', problem);

const completedWhileGenerating = (): InconsistentStateError =>
  inconsistentStack('is completed and generating at once');

const wrongFailure = (): InconsistentStateError =>
  inconsistentStack('has a failure that does not match its state');

export const stageOf = (row: {
  state: ChangeStackState;
  failure: StackFailure | null;
  completedAt: Date | null;
  redrafting: boolean;
  held: boolean;
  cohorts: readonly StackCohort[];
  removed: readonly RemovedLayer[];
}): ChangeStackStage => {
  const { state, failure, completedAt, redrafting, held, cohorts, removed } =
    row;
  const redraftedWhileNotReady = (): InconsistentStateError =>
    inconsistentStack(`is redrafted while ${state}`);
  const removesWhileNotReady = (): InconsistentStateError =>
    inconsistentStack(`removes layers while ${state}`);

  if (held && state !== 'generating') {
    throw inconsistentStack(
      'is held back from drafting, yet is already drafted',
    );
  }

  switch (state) {
    case 'generating':
      if (completedAt !== null) {
        throw completedWhileGenerating();
      }
      if (failure !== null) {
        throw wrongFailure();
      }
      if (redrafting) {
        throw redraftedWhileNotReady();
      }
      if (cohorts.length > 0) {
        throw inconsistentStack('is still generating, yet already has cohorts');
      }
      if (removed.length > 0) {
        throw removesWhileNotReady();
      }
      return { kind: state, held };
    case 'ready':
      if (completedAt === null) {
        throw completedWhileGenerating();
      }
      if (failure !== null) {
        throw wrongFailure();
      }
      return { kind: state, completedAt, redrafting, cohorts, removed };
    case 'failed':
      if (completedAt === null) {
        throw completedWhileGenerating();
      }
      if (failure === null) {
        throw wrongFailure();
      }
      if (redrafting) {
        throw redraftedWhileNotReady();
      }
      if (cohorts.length > 0) {
        throw inconsistentStack('failed, yet has cohorts');
      }
      if (removed.length > 0) {
        throw removesWhileNotReady();
      }
      return { kind: state, completedAt, failure };
  }
};

export const fileRows = (files: readonly DiffFile[]): StoredFile[] =>
  files.map((file) => ({
    path: file.path,
    previousPath: file.previousPath,
    status: file.status,
    binary: file.binary,
    ...(file.modes && { modes: { ...file.modes } }),
    hunks: file.hunks.map((hunk) => ({ ...hunk })),
  }));

export const binaryPatchRows = (
  files: readonly DiffFile[],
): StoredBinaryPatch[] =>
  files.flatMap(({ binaryPatch }, file) =>
    nonEmpty(binaryPatch) ? [{ file, patch: binaryPatch }] : [],
  );

export const factRows = (facts: DiffFacts): StoredFacts => ({
  hunks: facts.hunks.map((each) => ({ ...each })),
  links: facts.links.map((each) => ({ ...each })),
  imports: facts.imports.map((each) => ({ ...each })),
});

export const cohortRows = (cohorts: readonly StackCohort[]): StoredCohort[] =>
  cohorts.map((cohort) => ({
    ...cohort,
    layers: cohort.layers.map((layer) => ({
      ...layer,
      dependsOn: layer.dependsOn.map((each) => ({ ...each })),
      hunks: layer.hunks.map((entry) => ({ ...entry })),
      notes: layer.notes.map((note) => ({ ...note })),
      questions: layer.questions.map((each) => ({
        ...each,
        hunks: [...each.hunks],
      })),
      revision: layer.revision && { ...layer.revision },
    })),
  }));
