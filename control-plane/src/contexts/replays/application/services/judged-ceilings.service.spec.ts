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
  BY,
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
    memory.whileRunsStart(),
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
  it('pauses a calibration once its runs and judging them reach its ceiling', async () => {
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
      'paused',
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

// A check's replay of a 10 USD ceiling, whose first run cost 3 USD and is judged.
const checking = async (
  memory: InMemoryReplays,
): Promise<{ replay: Replay; run: RunId }> => {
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

  return { replay, run };
};

describe('JudgedCeilings.judgingAtCeiling (R11-P1-78)', () => {
  it('starts no judge session once a replay’s runs and judging them met its ceiling', async () => {
    const memory = new InMemoryReplays();
    const { replay, run } = await checking(memory);
    const ceilings = ceilingsFor(memory);

    await judgedAt(memory, replay, 6.99);
    expect(await ceilings.judgingAtCeiling(run, 1)).toBe('judges');

    await judgedAt(memory, replay, 0.01);
    expect(await ceilings.judgingAtCeiling(run, 1)).toBe('stops');
    expect(await ceilings.judgingAtCeiling(run, 3)).toBe('stops');
  });

  it('starts none for a replay that ended at its ceiling, but leaves a judge proposal’s marks and a run of no replay alone', async () => {
    const memory = new InMemoryReplays();
    const { replay, run } = await checking(memory);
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
    expect(await ceilings.judgingAtCeiling(run, 1)).toBe('stops');
    expect(await ceilings.judgingAtCeiling(run, 5)).toBe('judges');
    expect(await ceilings.judgingAtCeiling(RunId.of('run_elsewhere'), 1)).toBe(
      'judges',
    );
  });

  it('holds a paused calibration’s judging at its ceiling, so the run it paid for is judged once it resumes', async () => {
    const memory = new InMemoryReplays();
    const { replay, run } = await calibrating(memory);
    const ceilings = ceilingsFor(memory);

    await judgedAt(memory, replay, 6.99);
    expect(await ceilings.judgingAtCeiling(run, 1)).toBe('judges');

    await judgedAt(memory, replay, 0.01);
    expect(await ceilings.judgingAtCeiling(run, 1)).toBe('holds');

    await ceilings.judged({
      workspaceId: 'workspace_1',
      purpose: 'replays.change-judge',
      key: run.value,
    });

    expect((await memory.replayRepository.find(replay.id))?.current).toBe(
      'paused',
    );
    expect(await ceilings.judgingAtCeiling(run, 1)).toBe('holds');
  });

  it('ends unjudged a held judging of a paused calibration that was stopped, as its ceiling still pays for nothing more', async () => {
    const memory = new InMemoryReplays();
    const { replay, run } = await calibrating(memory);
    const ceilings = ceilingsFor(memory);

    await judgedAt(memory, replay, 7);
    await ceilings.judged({
      workspaceId: 'workspace_1',
      purpose: 'replays.change-judge',
      key: run.value,
    });

    const paused = present(await memory.replayRepository.find(replay.id));

    expect(paused.current).toBe('paused');
    await memory.replayRepository.save(paused.stop(NOW, BY, 'stale'));

    expect(await ceilings.judgingAtCeiling(run, 1)).toBe('stops');
  });
});
