import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import {
  PAUSED_LOOK_EVERY_MS,
  ResumePausedCalibrations,
} from '@replays/application/services/resume-paused-calibrations.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import { STATION } from '@replays/domain/replays.fake-spec';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const LINE = LineId.of('line_1');

const pausedOn = (id: string, line: LineId, resumable = true): Replay =>
  partial<Replay>({
    id: ReplayId.of(id),
    setId: ReplaySetId.of(`set_${id}`),
    station: { ...STATION, lineId: line },
    workspaceId: STATION.workspaceId,
    isPaused: true,
    isResumable: resumable,
  });

const resumerOf = (
  paused: readonly Replay[],
  takeUp = vi.fn<ReplayCalibrations['takeUp']>(async () => ({
    kind: 'waits',
  })),
  at = { now: 0 },
) => ({
  takeUp,
  at,
  resumer: new ResumePausedCalibrations(
    {
      paused: async () => paused,
      find: async (id) => paused.find((each) => each.id === id) ?? null,
    },
    { locked: async () => partial<ReplaySet>({}) },
    { takeUp },
    { now: () => new Date(at.now), sleep: async () => {} },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ warn: vi.fn() }),
  ),
});

describe('ResumePausedCalibrations', () => {
  it('looks at every paused calibration that may resume, then waits before it looks again', async () => {
    const asleep = pausedOn('replay_2', LINE, false);
    const { resumer, takeUp, at } = resumerOf([
      pausedOn('replay_1', LINE),
      asleep,
    ]);

    await resumer.processDue();
    expect(takeUp).toHaveBeenCalledTimes(1);

    at.now = PAUSED_LOOK_EVERY_MS - 1;
    await resumer.processDue();
    expect(takeUp).toHaveBeenCalledTimes(1);

    at.now = PAUSED_LOOK_EVERY_MS;
    await resumer.processDue();
    expect(takeUp).toHaveBeenCalledTimes(2);
  });

  it('looks at once at the paused calibrations of a line that changed, and only those', async () => {
    const { resumer, takeUp } = resumerOf([
      pausedOn('replay_1', LINE),
      pausedOn('replay_2', LineId.of('line_2')),
    ]);

    await resumer.lineChanged(LINE);

    expect(takeUp).toHaveBeenCalledTimes(1);
  });

  it('looks at once at the paused calibrations of a workspace whose search ended, and only those', async () => {
    const { resumer, takeUp } = resumerOf([pausedOn('replay_1', LINE)]);

    await resumer.searchEnded(WorkspaceId.of('workspace_other'));
    expect(takeUp).not.toHaveBeenCalled();

    await resumer.searchEnded(STATION.workspaceId);
    expect(takeUp).toHaveBeenCalledTimes(1);
  });

  it('leaves a calibration a run changed meanwhile to its next look, and goes on to the others', async () => {
    const takeUp = vi
      .fn<ReplayCalibrations['takeUp']>()
      .mockRejectedValueOnce(new ReplayVersionConflictError('replay_1'))
      .mockResolvedValue({ kind: 'waits' });
    const { resumer } = resumerOf(
      [pausedOn('replay_1', LINE), pausedOn('replay_3', LINE)],
      takeUp,
    );

    await resumer.lineChanged(LINE);

    expect(takeUp).toHaveBeenCalledTimes(2);
  });
});
