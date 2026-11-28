import { AnnounceRunUsageHandler } from '@runs/application/commands/handlers/announce-run-usage.handler';
import { AnnounceRunUsageCommand } from '@runs/application/commands/run-usage-announcement.commands';
import type { RunUsageWriterPort } from '@runs/application/ports/run-usage-writer.port';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import type { UsingRun } from '@runs/domain/entities/recorded-run-usage.entity';
import type { RunUsageRecorded } from '@runs/domain/events/run-usage-recorded.event';
import { InvalidRunRequesterError } from '@runs/domain/exceptions/invalid-run-requester.error';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import { UnknownRunUsage } from '@runs/domain/value-objects/run-usage.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const RUN = RunId.of('run_1');

const SINCE = new Date('2026-11-28T09:00:00Z');

const OTHER = RunId.of('run_2');

const UNREADABLE = RunId.of('run_3');

const usingRun = (id: RunId): UsingRun => ({
  id,
  workspaceId: WorkspaceId.of('ws_1'),
  requester: RunRequester.of({
    ...orderedFor.holdingTurn('task_1', 3).requester.parts,
    team: TeamId.of('team_1'),
  }),
  listed: true,
  attempt: RunAttempt.of(id, 2),
});

const announcing = () => {
  const announced: RunUsageRecorded[] = [];
  const asked: { since: Date; after: string | null; max: number }[] = [];
  const error = vi.fn();
  const usages = partial<RunUsageWriterPort>({
    recordedSince: async (since, after, max) => {
      asked.push({ since, after, max });

      return { runs: [RUN, UNREADABLE, OTHER], next: 'cursor_2' };
    },
    announce: async (runId, recordedAs) => {
      if (runId.equals(UNREADABLE)) {
        throw new InvalidRunRequesterError('needs an id');
      }

      announced.push(
        recordedAs({
          run: usingRun(runId),
          usage: UnknownRunUsage.because('recording-failed'),
        }).announced(),
      );
      return true;
    },
  });

  return {
    handler: new AnnounceRunUsageHandler(
      usages,
      partial<LoggerPort>({ error }),
    ),
    announced,
    asked,
    error,
  };
};

describe('AnnounceRunUsageHandler', () => {
  it('announces one page of recorded usage again, with who asked for each run, skipping a run that cannot be read, and gives the cursor of the next page', async () => {
    const { handler, announced, asked, error } = announcing();

    await expect(
      handler.execute(new AnnounceRunUsageCommand(SINCE, 'cursor_1', 50)),
    ).resolves.toEqual({ announced: 2, next: 'cursor_2' });

    expect(asked).toEqual([{ since: SINCE, after: 'cursor_1', max: 50 }]);
    expect(announced.map((each) => each.runId)).toEqual([RUN, OTHER]);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run_3' }),
      'The stored run cannot be read, so Spotlight does not announce its usage. Announce it again once the run is repaired',
    );
    expect(announced[0]).toMatchObject({
      attempt: RunAttempt.of(RUN, 2),
      usage: UnknownRunUsage.because('recording-failed'),
    });
    expect(announced[0]?.requester.subject).toBe('requester/subject/task_1');
  });
});
