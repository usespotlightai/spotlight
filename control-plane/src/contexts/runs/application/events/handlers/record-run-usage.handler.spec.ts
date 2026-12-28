import { RecordRunUsage } from '@runs/application/events/handlers/record-run-usage.handler';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type {
  RunUsageWriterPort,
  UsageReadings,
} from '@runs/application/ports/run-usage-writer.port';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import type { UsingRun } from '@runs/domain/entities/recorded-run-usage.entity';
import type { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import type { RunEnded } from '@runs/domain/events/run-ended.event';
import type { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import type { RunUsageRecorded } from '@runs/domain/events/run-usage-recorded.event';
import { Money } from '@runs/domain/value-objects/money.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import { UnknownRunUsage } from '@runs/domain/value-objects/run-usage.vo';
import { Tokens } from '@runs/domain/value-objects/tokens.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidModelUsageError } from '@shared-kernel/domain/exceptions/invalid-model-usage.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const RUN = RunId.of('run_1');

const usingRun = (over: Partial<UsingRun> = {}): UsingRun => ({
  id: RUN,
  workspaceId: WorkspaceId.of('ws_1'),
  requester: RunRequester.of({
    ...orderedFor.holdingTurn('task_1', 3).requester.parts,
    team: TeamId.of('team_1'),
  }),
  listed: true,
  attempt: RunAttempt.of(RUN, 2),
  ...over,
});

const recording = (
  found: UsingRun | 'not-ended' | 'unknown-run',
  journal: Partial<UsageReadings> = {},
) => {
  const recorded: RunUsageRecorded[] = [];
  const outcome = typeof found === 'string' ? found : 'recorded';
  const readings: UsageReadings = {
    run: typeof found === 'string' ? usingRun() : found,
    readings: () => [
      {
        handedOver: true,
        ms: 60_000,
        steps: [{ status: 'completed', change: null }],
        spent: { used: 40_000, size: 200_000, cost: Money.of(0.42, 'USD') },
        spentBySession: new Map([
          [
            'session_1',
            { used: 40_000, size: 200_000, cost: Money.of(0.42, 'USD') },
          ],
        ]),
        tokens: Tokens.of({ input: 1_200, output: 900 }),
        metered: ModelUsage.none(),
        calls: [],
        sessionTotals: new Map(),
        usageUnreadable: false,
        contextOverflowed: false,
        workingCopyChangedLines: null,
      },
    ],
    ...journal,
  };
  const usages: Pick<
    RunUsageWriterPort,
    'earlierDueOf' | 'record' | 'recordUnread'
  > = {
    earlierDueOf: async () => [],
    record: async (_, usageOf) => {
      if (outcome === 'recorded') {
        const event = usageOf(readings).recordedFirst(true);
        if (event) {
          recorded.push(event);
        }
      }
      return outcome;
    },
    recordUnread: async (_, usageOf) => {
      if (outcome === 'recorded') {
        const event = usageOf(readings.run).recordedFirst(true);
        if (event) {
          recorded.push(event);
        }
      }
      return outcome;
    },
  };
  const launch = partial<HarnessLaunchPort>({
    skillHomes: () => ['.claude/skills'],
  });
  const error = vi.fn();

  return {
    handler: new RecordRunUsage(
      partial<RunUsageWriterPort>(usages),
      launch,
      partial<LoggerPort>({ error }),
    ),
    recorded,
    error,
  };
};

const ended = partial<RunEnded>({ runId: RUN });

describe('RecordRunUsage', () => {
  it('records the usage of a completed run with who asked for it and whether it is listed', async () => {
    const { handler, recorded } = recording(usingRun());

    await handler.onRunEnded(ended);

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      attempt: RunAttempt.of(RUN, 2),
      listed: true,
      usage: {
        known: true,
        ms: 60_000,
        steps: 1,
        harnessCost: Money.of(0.42, 'USD'),
        spentCosts: [Money.of(0.42, 'USD')],
        unpricedCalls: 0,
      },
    });
    expect(recorded[0]?.requester.subject).toBe('requester/subject/task_1');
    expect(recorded[0]?.requester.token).toBe('3');
  });

  it('records the usage of an exhausted run the same way, for any requester', async () => {
    const { handler, recorded } = recording(
      usingRun({
        requester: RunRequester.of({
          owner: 'replays',
          kind: 'search',
          id: 'search_1',
          token: '1',
          team: TeamId.of('team_1'),
        }),
        listed: false,
      }),
    );

    await handler.onRunEnded(partial<RunExhausted>({ runId: RUN }));

    expect(recorded[0]?.requester.subject).toBe('replays/search/search_1');
    expect(recorded[0]?.listed).toBe(false);
  });

  it('records the usage of a cancelled run, since its agent may have spent before it stopped', async () => {
    const { handler, recorded } = recording(usingRun());

    await handler.onRunEnded(partial<RunCancelled>({ runId: RUN }));

    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.usage).toMatchObject({ known: true, steps: 1 });
  });

  it('records the usage as unknown and reports it as an error, where the journal cannot be read', async () => {
    const { handler, recorded, error } = recording(usingRun(), {
      readings: () => {
        throw new InvalidModelUsageError('counts calls as whole numbers');
      },
    });

    await handler.recordUsageOf(RUN);

    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.usage).toEqual(
      UnknownRunUsage.because('journal-unreadable'),
    );
    expect(error).toHaveBeenCalledWith(
      { runId: 'run_1', reason: 'journal-unreadable' },
      'Spotlight could not read what a run used, so its usage is unknown',
    );
  });

  it('records the usage as unknown where an entry about usage cannot be read', async () => {
    const { handler, recorded, error } = recording(usingRun(), {
      readings: () => [
        {
          handedOver: true,
          ms: 60_000,
          steps: [],
          spent: null,
          spentBySession: new Map(),
          tokens: Tokens.UNREPORTED,
          metered: ModelUsage.none(),
          calls: [],
          sessionTotals: new Map(),
          usageUnreadable: true,
          contextOverflowed: false,
          workingCopyChangedLines: null,
        },
      ],
    });

    await handler.recordUsageOf(RUN);

    expect(recorded[0]?.usage).toEqual(
      UnknownRunUsage.because('usage-entry-unreadable'),
    );
    expect(error).toHaveBeenCalledWith(
      { runId: 'run_1', reason: 'usage-entry-unreadable' },
      'Spotlight could not read what a run used, so its usage is unknown',
    );
  });

  it('records earlier runs of the same chat or task first, and goes on where one cannot be recorded', async () => {
    const asked: string[] = [];
    const error = vi.fn();
    const broken = new Error('the journal store is unavailable');
    const handler = new RecordRunUsage(
      partial<RunUsageWriterPort>({
        earlierDueOf: async () => [RunId.of('run_a'), RunId.of('run_b')],
        recordApart: async (run) => {
          asked.push(run.value);

          if (run.value === 'run_a') {
            throw broken;
          }

          return 'recorded';
        },
        record: async (run) => {
          asked.push(run.value);

          return 'recorded';
        },
      }),
      partial<HarnessLaunchPort>({}),
      partial<LoggerPort>({ error }),
    );

    expect(await handler.recordUsageOf(RUN)).toBe('recorded');
    expect(asked).toEqual(['run_a', 'run_b', 'run_1']);
    expect(error).toHaveBeenCalledWith(
      { runId: 'run_a', before: 'run_1', error: broken },
      'Spotlight could not record the usage of an earlier run yet, so the next run may count its cost too',
    );
  });

  it('lets a stored state that is not consistent fail the recording, so it is tried again and reported', async () => {
    const { handler, recorded } = recording(usingRun(), {
      readings: () => {
        throw new InconsistentStateError('run', 'has no attempt');
      },
    });

    await expect(handler.recordUsageOf(RUN)).rejects.toBeInstanceOf(
      InconsistentStateError,
    );
    expect(recorded).toEqual([]);
  });

  it('lets an error that is not about the journal fail the recording, so it is tried again', async () => {
    const { handler, recorded } = recording(usingRun(), {
      readings: () => {
        throw new Error('the database went away');
      },
    });

    await expect(handler.recordUsageOf(RUN)).rejects.toThrow(
      'the database went away',
    );
    expect(recorded).toEqual([]);
  });

  it('records the usage as unknown with its reason, without reading the journal, once recording it kept failing', async () => {
    const { handler, recorded } = recording(usingRun(), {
      readings: () => {
        throw new Error('the journal must not be read');
      },
    });

    await handler.recordUnknownUsageOf(RUN, 'recording-failed');

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      attempt: RunAttempt.of(RUN, 2),
      usage: UnknownRunUsage.because('recording-failed'),
    });
  });

  it('records nothing for a run that is not ended or not known, and says so', async () => {
    const running = recording('not-ended');
    const unknown = recording('unknown-run');

    await expect(running.handler.recordUsageOf(RUN)).resolves.toBe('not-ended');
    await expect(
      unknown.handler.recordUnknownUsageOf(RUN, 'recording-failed'),
    ).resolves.toBe('unknown-run');

    expect(running.recorded).toEqual([]);
    expect(unknown.recorded).toEqual([]);
  });
});
