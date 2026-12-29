import {
  CLOCK,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { StopMispricedCalibrations } from '@replays/application/services/stop-mispriced-calibrations.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import {
  aReplay,
  aSet,
  candidateOf,
  endOf,
  FINGERPRINT,
  measuresOf,
  NOW,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

// r11-a Code Review (R11-P3-16): 30 tasks twice, planned at $0.076 a run within an $11 ceiling, $6.43 of it for judging.
const calibrationAt = (cost: number, runs: number, plannedRate = 0.076) => {
  const started = aReplay({
    id: 'replay_calibration',
    count: 30,
    repeats: 2,
    calibration: true,
    candidate: candidateOf('live'),
    ceiling: 11,
    judgingPart: 6.43,
    plannedRate,
  });
  const reserving = started.reserving(slots(runs), runIds(), NOW);

  return reserving.entries.reduce((built, entry) => {
    const run = entry.run;

    return run
      ? built
          .confirm(run, FINGERPRINT, NOW)
          .recordRunEnd(run, endOf('completed'))
          .measure(run, measuresOf(cost, 60_000, 10), NOW)
      : built;
  }, reserving);
};

const stopping = (replay: Replay) => {
  const saved: Replay[] = [];
  let locked = false;
  const service = new StopMispricedCalibrations(
    partial<ReplayRepository>({
      find: async () => replay,
      locked: async () => {
        locked = true;
        return replay;
      },
      // Its runs start and end, so another save comes between a read and its save.
      save: async (each: Replay) => {
        if (!locked) {
          throw new ReplayVersionConflictError(each.id.value);
        }
        saved.push(each);
      },
    }),
    TRANSACTION,
    CLOCK,
  );

  return { service, saved };
};

const concluded = (replay: Replay) =>
  new ReplayEntryConcluded(
    replay.id,
    aSet(30).workspaceId,
    replay.setId,
    replay.entries[0]?.run ?? runIds()(),
  );

describe('stopping a calibration whose runs cost well above its plan (R11-P3-16)', () => {
  it('stops it once ten runs cost more than half again what its plan priced, before it spends the rest', async () => {
    const replay = calibrationAt(0.22, 10);
    const { service, saved } = stopping(replay);

    await service.entryConcluded(concluded(replay));

    expect(saved.map((each) => [each.current, each.stoppedBecause])).toEqual([
      ['stopped', 'mispriced'],
    ]);
  });

  it('lets one priced as its plan said, and one with too few priced runs yet, run on', async () => {
    const asPlanned = calibrationAt(0.22, 10, 0.2);
    const early = calibrationAt(0.22, 9);
    const planned = stopping(asPlanned);
    const few = stopping(early);

    await planned.service.entryConcluded(concluded(asPlanned));
    await few.service.entryConcluded(concluded(early));

    expect([planned.saved, few.saved]).toEqual([[], []]);
  });
});
