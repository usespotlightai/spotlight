import type { RunJournalPort } from '@runs/application/ports/run-journal.port';
import type { RunStreamPort } from '@runs/application/ports/run-stream.port';
import { BriefingMarks } from '@runs/application/services/briefing-marks.service';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunBriefed } from '@runs/domain/events/run-briefed.event';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { BriefingSection } from '@runs/domain/value-objects/run-briefing.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-28T09:00:00.000Z');
const RUN = RunId.of('run_1');

const briefed = (
  added: readonly { hook: string; text: string }[],
  removed: readonly string[] = [],
) =>
  new RunBriefed(
    RUN,
    WorkspaceId.of('ws_1'),
    orderedFor.holdingTurn('task_1', 0).requester,
    RunAttempt.of(RUN, 1),
    NOW,
    added.map(({ hook, text }) => BriefingSection.of(hook, text)),
    removed,
  );

const marking = (inserted = true) => {
  const appendControlPlaneEntry = vi.fn(async () => ({
    seq: -1_000_000,
    type: 'hook.briefed',
    data: 'e30=',
    at: NOW,
    inserted,
  }));
  const publish = vi.fn();
  const marks = new BriefingMarks(
    partial<RunJournalPort>({ appendControlPlaneEntry }),
    partial<RunStreamPort>({ publish }),
  );

  return { marks, appendControlPlaneEntry, publish };
};

const RECORD = { id: 'evt_1', recordedAt: NOW };

describe('BriefingMarks', () => {
  it('journals each section a hook added to the briefing, and streams it', async () => {
    const { marks, appendControlPlaneEntry, publish } = marking();

    await marks.onRunBriefed(
      briefed([{ hook: 'failing-test', text: 'api.spec.ts fails' }]),
      RECORD,
    );

    expect(appendControlPlaneEntry).toHaveBeenCalledWith(
      RunAttempt.of(RUN, 1),
      {
        type: 'hook.briefed',
        hook: 'failing-test',
        text: 'api.spec.ts fails',
        at: NOW,
      },
      'evt_1/hook.briefed/failing-test',
    );
    expect(publish).toHaveBeenCalledWith('run_1', [
      expect.objectContaining({
        type: 'hook.briefed',
        message: 'Hook failing-test added to the briefing',
        attempt: 1,
      }),
    ]);
  });

  it('journals each hook that no longer adds to the briefing', async () => {
    const { marks, appendControlPlaneEntry } = marking();

    await marks.onRunBriefed(briefed([], ['failing-test']), RECORD);

    expect(appendControlPlaneEntry).toHaveBeenCalledWith(
      RunAttempt.of(RUN, 1),
      { type: 'hook.unbriefed', hook: 'failing-test', at: NOW },
      'evt_1/hook.unbriefed/failing-test',
    );
  });

  it('streams nothing for a section the journal already had', async () => {
    const { marks, appendControlPlaneEntry, publish } = marking(false);

    await marks.onRunBriefed(
      briefed([{ hook: 'failing-test', text: 'api.spec.ts fails' }]),
      RECORD,
    );

    expect(appendControlPlaneEntry).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
  });
});
