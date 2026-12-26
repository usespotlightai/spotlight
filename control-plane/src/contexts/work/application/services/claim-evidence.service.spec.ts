import { runJournalReadings } from '@runs/application/ports/run-journal-readings.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import { ClaimEvidence } from '@work/application/services/claim-evidence.service';
import { opened } from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { Handover } from '@work/domain/value-objects/handover.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { describe, expect, it } from 'vitest';

const NOON = new Date('2026-12-26T12:00:00.000Z');

const unbackedIn = (note: string, task: Task) =>
  new ClaimEvidence(
    partial<RunJournalReaderPort>({ attemptsOfRun: async () => [] }),
    runJournalReadings(),
  ).unbackedIn(
    RunId.of('run_1'),
    Handover.of({ next: 'code-review', note }),
    task,
    null,
  );

describe('ClaimEvidence', () => {
  it('takes a merge the line was told of for one, before the task records it', async () => {
    const task = Task.rehydrate({
      ...opened('implementation'),
      ownedPullRequests: [
        OwnedPullRequest.of(
          PullRequestUrl.of('https://github.com/acme/api/pull/5'),
          NOON,
        ).routedClose({ merged: true, at: NOON }),
      ],
    });

    expect(await unbackedIn('PR #5 merged.', task)).toEqual([]);
  });
});
