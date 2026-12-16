import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { PairJudgePort } from '@replays/application/ports/pair-judge.port';
import { JudgedCeilings } from '@replays/application/services/judged-ceilings.service';
import {
  CLOCK,
  InMemoryReplays,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aReplay,
  candidateOf,
  FINGERPRINT,
  measuresOf,
  NOW,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const ceilingsFor = (memory: InMemoryReplays) =>
  new JudgedCeilings(
    partial<ChangeJudgePort>({
      roundOf: (session) =>
        ChangeJudgingRound.of({
          runId: RunId.of(session.key),
          judging: 1,
          attempt: 1,
        }),
    }),
    partial<PairJudgePort>({ roundOf: () => null }),
    memory.replayRepository,
    memory.searchRepository,
    memory.replaySpendRepository,
    CLOCK,
    TRANSACTION,
    { newestOf: async () => null },
  );

// A calibration outside a search of a 10 USD ceiling, whose first run cost 3 USD and is judged.
const calibrating = async (
  memory: InMemoryReplays,
): Promise<{ replay: Replay; run: RunId }> => {
  const reserved = aReplay({
    count: 4,
    ceiling: 10,
    calibration: true,
    repeats: 2,
    candidate: candidateOf('live'),
  }).reserving(slots(2), runIds(), NOW);
  const run = present(reserved.entries[0]?.run);
  const replay = reserved
    .confirm(run, FINGERPRINT, NOW)
    .measure(run, measuresOf(3), NOW);

  await memory.replayRepository.add(replay);

  return { replay, run };
};

const judgedAt = (memory: InMemoryReplays, replay: Replay, amount: number) =>
  memory.replaySpendRepository.record({
    workspaceId: WorkspaceId.of('workspace_1'),
    purpose: 'replays.change-judge',
    key: `judging_${amount}`,
    replayId: replay.id,
    lineId: replay.station.lineId,
    stationId: replay.station.stationId,
    spent: Money.of(amount, 'USD'),
    at: NOW,
  });

describe('JudgedCeilings (R10-21)', () => {
  it('stops a calibration once its runs and judging them reach its ceiling', async () => {
    const memory = new InMemoryReplays();
    const { replay, run } = await calibrating(memory);
    const session = {
      workspaceId: 'workspace_1',
      purpose: 'replays.change-judge',
      key: run.value,
    };

    await judgedAt(memory, replay, 6.99);
    await ceilingsFor(memory).judged(session);
    expect((await memory.replayRepository.find(replay.id))?.current).toBe(
      replay.current,
    );

    await judgedAt(memory, replay, 0.01);
    await ceilingsFor(memory).judged(session);
    expect((await memory.replayRepository.find(replay.id))?.current).toBe(
      'ceiling-reached',
    );
  });

  it('stops a check’s replay once its runs and judging them reach its own ceiling (R11 F11)', async () => {
    const memory = new InMemoryReplays();
    const reserved = aReplay({
      count: 4,
      ceiling: 10,
      repeats: 1,
      candidate: candidateOf('searched'),
    }).reserving(slots(2), runIds(), NOW);
    const run = present(reserved.entries[0]?.run);
    const replay = reserved
      .confirm(run, FINGERPRINT, NOW)
      .measure(run, measuresOf(3), NOW);

    await memory.replayRepository.add(replay);
    await judgedAt(memory, replay, 7);
    await ceilingsFor(memory).judged({
      workspaceId: 'workspace_1',
      purpose: 'replays.change-judge',
      key: run.value,
    });

    expect((await memory.replayRepository.find(replay.id))?.current).toBe(
      'ceiling-reached',
    );
  });

  it('leaves a replay alone when no run of it was judged', async () => {
    const memory = new InMemoryReplays();
    const { replay } = await calibrating(memory);

    await judgedAt(memory, replay, 9);
    await ceilingsFor(memory).judged({
      workspaceId: 'workspace_1',
      purpose: 'replays.change-judge',
      key: 'run_elsewhere',
    });

    expect((await memory.replayRepository.find(replay.id))?.current).toBe(
      replay.current,
    );
  });
});

describe('JudgedCeilings.stopsJudging (R11-P1-78)', () => {
  it('starts no judge session once a replay’s runs and judging them met its ceiling', async () => {
    const memory = new InMemoryReplays();
    const { replay, run } = await calibrating(memory);
    const ceilings = ceilingsFor(memory);

    await judgedAt(memory, replay, 6.99);
    expect(await ceilings.stopsJudging(run, 1)).toBe(false);

    await judgedAt(memory, replay, 0.01);
    expect(await ceilings.stopsJudging(run, 1)).toBe(true);
    expect(await ceilings.stopsJudging(run, 3)).toBe(true);
  });

  it('starts none for a replay that ended at its ceiling, but leaves a judge proposal’s marks and a run of no replay alone', async () => {
    const memory = new InMemoryReplays();
    const { replay, run } = await calibrating(memory);
    const ceilings = ceilingsFor(memory);

    await judgedAt(memory, replay, 7);
    await ceilings.judged({
      workspaceId: 'workspace_1',
      purpose: 'replays.change-judge',
      key: run.value,
    });

    expect((await memory.replayRepository.find(replay.id))?.current).toBe(
      'ceiling-reached',
    );
    expect(await ceilings.stopsJudging(run, 1)).toBe(true);
    expect(await ceilings.stopsJudging(run, 5)).toBe(false);
    expect(await ceilings.stopsJudging(RunId.of('run_elsewhere'), 1)).toBe(
      false,
    );
  });
});
