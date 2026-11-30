import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  earlyReadOfKey,
  type KeyedEarlyRead,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import { listed } from '@maintenance/domain/services/usage-detectors/finding-text';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const MEMORY_DRAFT_LIMIT = 1_000;

const RECALL_OPENING = 'Before they change anything, runs usually check ';

const RECALL_CLOSING = '. Start there.';

export interface MemoryDraft {
  readonly taskId: TaskId;
  readonly runId: RunId;
  readonly steps: readonly number[];
  readonly body: string;
}

const shownOf = (read: KeyedEarlyRead): string =>
  read.kind === 'read' ? read.target : `the search "${read.target}"`;

const listOf = (reads: readonly string[], kept: number): string => {
  const more = reads.length - kept;

  return listed([
    ...reads.slice(0, kept),
    ...(more > 0 ? [`${more} more`] : []),
  ]);
};

const recallOf = (reads: readonly string[]): string => {
  const room =
    MEMORY_DRAFT_LIMIT - RECALL_OPENING.length - RECALL_CLOSING.length;
  let kept = reads.length;

  while (kept > 1 && listOf(reads, kept).length > room) {
    kept -= 1;
  }

  return `${RECALL_OPENING}${listOf(reads, kept)}${RECALL_CLOSING}`;
};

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

  const reads = finding.targets.flatMap((each) => {
    const read = earlyReadOfKey(each);

    return read ? [shownOf(read)] : [];
  });

  if (reads.length === 0) {
    throw new PatternNotRoutableError(
      'a memory drafted from runs names what the runs check first, and the pattern names nothing they read',
    );
  }

  return {
    taskId: cited.taskId,
    runId: cited.runId,
    steps: cited.steps,
    body: recallOf(reads),
  };
};
