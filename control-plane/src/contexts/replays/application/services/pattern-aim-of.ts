import type { SearchedPattern } from '@replays/application/ports/station-search-requests.port';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// The pattern maintenance hands over, as a search or a check aims at it.
export const patternAimOf = (pattern: SearchedPattern): PatternAim =>
  PatternAim.of({
    code: pattern.code,
    shows: pattern.shows,
    gate: pattern.gate,
    tasks: pattern.tasks.map((each) => TaskId.of(each)),
    runs: pattern.runs.map((each) => ({
      runId: RunId.of(each.runId),
      taskId: TaskId.of(each.taskId),
    })),
    proof: pattern.proof ?? 'replay',
    unused: pattern.unused ?? [],
    recent: pattern.recent ?? null,
    countsToolErrors: pattern.countsToolErrors ?? false,
    lowersCost: pattern.lowersCost ?? false,
    claim: pattern.claim ?? null,
  });
