import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import { cut } from '@maintenance/domain/services/usage-detectors/finding-text';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const MEMORY_DRAFT_LIMIT = 1_000;

export interface MemoryDraft {
  readonly taskId: TaskId;
  readonly runId: RunId;
  readonly steps: readonly number[];
  readonly body: string;
}

export const memoryDraftOf = (pattern: Pattern): MemoryDraft => {
  const { evidence } = pattern;

  if (evidence.source !== 'usage' || pattern.filesTo !== 'memory') {
    throw new PatternNotRoutableError(
      'a memory drafted from runs comes from a usage pattern that files a memory',
    );
  }

  const { finding } = evidence;
  const cited = finding.examples.find((each) => each.steps.length > 0);

  if (!cited) {
    throw new PatternNotRoutableError(
      'a memory drafted from runs cites the steps of a run, and no example run names one',
    );
  }

  return {
    taskId: cited.taskId,
    runId: cited.runId,
    steps: cited.steps,
    body: cut(
      [
        `${finding.summary}.`,
        ...finding.facts.map((each) => `${each.label}: ${each.value}.`),
        ...(finding.proposal === null ? [] : [`${finding.proposal}.`]),
      ].join(' '),
      MEMORY_DRAFT_LIMIT,
    ),
  };
};
