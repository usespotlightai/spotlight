import type { RunJournalPort } from '@runs/application/ports/run-journal.port';
import type { RunStreamPort } from '@runs/application/ports/run-stream.port';
import type { RunUsageWriterPort } from '@runs/application/ports/run-usage-writer.port';
import type { MeteredToolCall } from '@runs/application/ports/tool-meters.port';
import { ToolMeters } from '@runs/application/services/tool-meters.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-27T09:00:00.000Z');

const claimed = () =>
  Run.enqueue({
    id: RunId.of('run_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('dev'),
    ...orderedFor.spec(),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
    }),
  }).claim(claimer(RunnerId.of('runner_1')), NOW);

const CALL: MeteredToolCall = {
  attempt: 1,
  tool: 'clairic.extract',
  integration: 'clairic',
  hook: null,
  model: 'clairic-1',
  inputTokens: 900,
  outputTokens: 20,
  cost: { amount: 0.0009, currency: 'USD' },
};

const metering = (run: Run | null = claimed(), recorded = false) => {
  const usages: Pick<RunUsageWriterPort, 'beforeUsageRecorded'> = {
    beforeUsageRecorded: async (_, work) =>
      recorded ? { recorded: true } : { recorded: false, done: await work() },
  };
  const appendControlPlaneEntry = vi.fn(
    async (_: RunAttempt, entry: { type: string; at: Date }) => ({
      seq: -1_000_000,
      type: entry.type,
      at: entry.at,
      data: 'facts',
      inserted: true,
    }),
  );
  const publish = vi.fn();

  return {
    appendControlPlaneEntry,
    publish,
    meters: new ToolMeters(
      partial<RunRepository>({ findById: async () => run }),
      partial<RunUsageWriterPort>(usages),
      partial<RunJournalPort>({ appendControlPlaneEntry }),
      partial<RunStreamPort>({ publish }),
      { generate: () => 'call_1' },
    ),
  };
};

describe('ToolMeters', () => {
  it('journals what a tool used to the attempt that called it, and streams it', async () => {
    const { meters, appendControlPlaneEntry, publish } = metering();

    expect(await meters.record('run_1', CALL, NOW)).toBe('journalled');
    expect(appendControlPlaneEntry).toHaveBeenCalledWith(
      expect.objectContaining({ number: 1 }),
      { type: 'tool.metered', call: CALL, at: NOW },
      'call_1',
    );
    expect(publish).toHaveBeenCalledWith('run_1', [
      {
        type: 'tool.metered',
        data: 'facts',
        message: 'clairic.extract used clairic-1',
        seq: -1_000_000,
        attempt: 1,
        at: NOW.toISOString(),
      },
    ]);
  });

  it('journals nothing for a run it cannot find, or an attempt the run never made', async () => {
    const gone = metering(null);
    const other = metering();

    expect(await gone.meters.record('run_1', CALL, NOW)).toBe('no-run');
    expect(
      await other.meters.record('run_1', { ...CALL, attempt: 3 }, NOW),
    ).toBe('no-run');

    expect(gone.appendControlPlaneEntry).not.toHaveBeenCalled();
    expect(other.appendControlPlaneEntry).not.toHaveBeenCalled();
  });

  it('journals nothing for a call that comes after the run’s usage was recorded, and says so', async () => {
    const { meters, appendControlPlaneEntry, publish } = metering(
      claimed(),
      true,
    );

    expect(await meters.record('run_1', CALL, NOW)).toBe('after-usage');
    expect(appendControlPlaneEntry).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});
