import { TWO_CLAIM_MARKS } from '@replays/domain/value-objects/judging-attempt';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { StoredPatternAim } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// An aim written by code from before R11-P3-25 while it still ran beside the migration names only its unused skills.
const unusedOf = (stored: StoredPatternAim) =>
  stored.unused ??
  (stored.unusedSkills ?? []).map((name) => ({ part: 'skill' as const, name }));

export const aimOf = (stored: StoredPatternAim | null): PatternAim | null =>
  stored &&
  PatternAim.of({
    code: stored.code,
    shows: stored.shows,
    gate: stored.gate,
    tasks: stored.tasks.map((each) => TaskId.of(each)),
    runs: stored.runs.map((each) => ({
      runId: RunId.of(each.runId),
      taskId: TaskId.of(each.taskId),
    })),
    reproduction: stored.reproduction && { ...stored.reproduction },
    proof: stored.proof ?? 'replay',
    recent: stored.recent ?? null,
    countsToolErrors: stored.countsToolErrors ?? false,
    unused: unusedOf(stored),
    claim: stored.claim ?? null,
    claimMarks: stored.claimMarks ?? TWO_CLAIM_MARKS,
    quiet: stored.quiet ?? false,
    replaysUntrusted: stored.replaysUntrusted ?? false,
    lowersCost: stored.lowersCost ?? false,
    ladder: stored.ladder ?? [],
  });

export const storedAim = (aim: PatternAim | null): StoredPatternAim | null =>
  aim && {
    code: aim.code,
    shows: aim.shows,
    gate: aim.gate,
    tasks: aim.tasks.map((each) => each.value),
    runs: aim.runs.map((each) => ({
      runId: each.runId.value,
      taskId: each.taskId.value,
    })),
    reproduction: aim.reproduction && { ...aim.reproduction },
    proof: aim.proof,
    recent: aim.recent,
    countsToolErrors: aim.countsToolErrors,
    unused: aim.unused.map((each) => ({ ...each })),
    claim: aim.claim,
    claimMarks: aim.claimMarks,
    quiet: aim.quiet,
    replaysUntrusted: aim.replaysUntrusted,
    lowersCost: aim.lowersCost,
    ladder: [...aim.ladder],
  };
