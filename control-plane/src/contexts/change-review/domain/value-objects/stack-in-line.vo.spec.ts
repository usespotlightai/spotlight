import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { DraftingJob } from '@change-review/domain/value-objects/drafting-job.vo';
import { StackInLine } from '@change-review/domain/value-objects/stack-in-line.vo';
import {
  JOB_LEASE_MS,
  MAX_JOB_ATTEMPTS,
  PendingJob,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOON = new Date(Date.UTC(2026, 11, 3, 12));

const NEXT = new Date(NOON.getTime() + JOB_LEASE_MS);

// As a server that knows no sessions left it, so without the number of one.
const leftBy = (attempts: number): StackInLine =>
  StackInLine.of({
    id: ChangeStackId.of('mine'),
    workspaceId: WorkspaceId.of('ws_1'),
    runId: null,
    taskId: null,
    repository: null,
    state: 'generating',
    held: false,
    redrafting: false,
    drafting: DraftingJob.rehydrate(
      PendingJob.rehydrate({
        attempts,
        nextAttemptAt: NEXT,
        waitingSince: null,
      }),
      null,
    ),
  });

describe('StackInLine', () => {
  it('rests for no next session once its last try is over', () => {
    expect(leftBy(MAX_JOB_ATTEMPTS - 1).restsUntil(NOON)).toEqual(NEXT);
    expect(leftBy(MAX_JOB_ATTEMPTS).restsUntil(NOON)).toBeNull();
    expect(leftBy(MAX_JOB_ATTEMPTS).awaitsDraft).toBe(false);
  });
});
