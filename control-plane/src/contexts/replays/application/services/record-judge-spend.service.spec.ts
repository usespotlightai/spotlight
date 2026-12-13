import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { PairJudgePort } from '@replays/application/ports/pair-judge.port';
import { RecordJudgeSpend } from '@replays/application/services/record-judge-spend.service';
import { InMemoryReplays } from '@replays/application/services/replays.fake-spec';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { OWN_WORK_ATTEMPT } from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T18:00:00.000Z');

const SEARCHED_RUN = RunId.of('run_searched');

const CHECKED_RUN = RunId.of('run_checked');

const CALIBRATING_RUN = RunId.of('run_calibrating');

const BASELINE_RUN = RunId.of('run_baseline');

const STATION = {
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
};

const replayOf = (searchId: SearchId | null, calibrates = false) =>
  partial<Replay>({
    id: ReplayId.of(`replay_${calibrates}`),
    searchId,
    spendsOwnCeiling: searchId === null,
    calibratesOutsideSearch: calibrates,
    station: partial<Replay['station']>(STATION),
  });

const recorder = (memory: InMemoryReplays) =>
  new RecordJudgeSpend(
    partial<ChangeJudgePort>({
      roundOf: (session) =>
        session.purpose === 'replays.change-judge'
          ? ChangeJudgingRound.of({
              runId: RunId.of(session.key),
              judging: 1,
              attempt: 1,
            })
          : null,
    }),
    partial<PairJudgePort>({
      roundOf: (session) =>
        session.purpose === 'replays.side-by-side-judge'
          ? SideBySideJudgingRound.of({
              runId: RunId.of(session.key),
              otherRunId: RunId.of('run_other'),
              attempt: 1,
            })
          : null,
    }),
    partial<ReplayRepository>({
      ranAs: async (run) =>
        run.equals(SEARCHED_RUN)
          ? replayOf(SearchId.of('search_1'))
          : run.equals(CHECKED_RUN) || run.equals(BASELINE_RUN)
            ? replayOf(null)
            : run.equals(CALIBRATING_RUN)
              ? replayOf(null, true)
              : null,
    }),
    memory.judgeSpendRepository,
    partial<ClockPort>({ now: () => NOW }),
    memory.proposalRepository,
    memory.proposalSpendRepository,
    memory.replaySpendRepository,
    memory.ownWorkRepository,
  );

const spent = (purpose: string, key: string, amount: number) => ({
  workspaceId: 'ws_1',
  purpose,
  key,
  amount,
  currency: 'USD',
});

describe('RecordJudgeSpend', () => {
  it('counts what judging a search’s replay run cost against the search, once a session', async () => {
    const memory = new InMemoryReplays();
    const recording = recorder(memory);

    await recording.spent(
      spent('replays.change-judge', SEARCHED_RUN.value, 0.05),
    );
    await recording.spent(
      spent('replays.change-judge', SEARCHED_RUN.value, 0.07),
    );
    await recording.spent(
      spent('replays.side-by-side-judge', SEARCHED_RUN.value, 0.03),
    );

    const spends = await memory.judgeSpendRepository.ofSearches([
      SearchId.of('search_1'),
    ]);

    expect(spends.map((each) => each.spent)).toEqual([
      Money.of(0.07, 'USD'),
      Money.of(0.03, 'USD'),
    ]);
  });

  it('leaves out sessions of other purposes', async () => {
    const memory = new InMemoryReplays();
    const recording = recorder(memory);

    await recording.spent(spent('insights.judge', SEARCHED_RUN.value, 0.05));
    await recording.spent(spent('insights.judge', CHECKED_RUN.value, 0.05));

    expect(memory.judgeSpends.size).toBe(0);
    expect(memory.replaySpends.size).toBe(0);
  });

  it('counts judging a check’s replay against that replay, so its own ceiling sees it (R11 F11)', async () => {
    const memory = new InMemoryReplays();
    const recording = recorder(memory);

    await recording.spent(
      spent('replays.change-judge', CHECKED_RUN.value, 0.05),
    );
    await recording.spent(
      spent('replays.side-by-side-judge', CHECKED_RUN.value, 0.03),
    );

    const spends = await memory.replaySpendRepository.ofReplays([
      ReplayId.of('replay_false'),
    ]);

    expect(spends.map((each) => each.spent)).toEqual([
      Money.of(0.05, 'USD'),
      Money.of(0.03, 'USD'),
    ]);
    expect(memory.judgeSpends.size).toBe(0);
  });

  it('counts judging a calibration outside a search against its line once a session, and no search’s run or check’s there (DOP-77)', async () => {
    const memory = new InMemoryReplays();
    const recording = recorder(memory);

    memory.replays.set('replay_true', replayOf(null, true));
    memory.replays.set('replay_false', replayOf(null));

    await recording.spent(
      spent('replays.change-judge', CALIBRATING_RUN.value, 0.05),
    );
    await recording.spent(
      spent('replays.change-judge', CALIBRATING_RUN.value, 0.07),
    );
    await recording.spent(
      spent('replays.change-judge', BASELINE_RUN.value, 0.05),
    );
    await recording.spent(
      spent('replays.change-judge', SEARCHED_RUN.value, 0.05),
    );

    const spends = await memory.replaySpendRepository.ofLineCalibrationsSince(
      STATION.lineId,
      NOW,
    );

    expect(
      spends.map((each) => [each.replayId.value, each.stationId.value]),
    ).toEqual([['replay_true', 'station_1']]);
    expect(spends.map((each) => each.spent)).toEqual([Money.of(0.07, 'USD')]);
    expect(memory.judgeSpends.size).toBe(1);
  });

  it('counts judging the own work of a first run people sent back against the calibration that asked for it (R11-P3-18)', async () => {
    const memory = new InMemoryReplays();
    const sentBack = RunId.of('run_sent_back');
    const calibrating = replayOf(null, true);

    await memory.ownWorkRepository.add(
      OwnWorkJudgment.requested({
        replayId: calibrating.id,
        workspaceId: WorkspaceId.of('ws_1'),
        original: sentBack,
        taskId: TaskId.of('task_1'),
        reference: AcceptedReference.of({
          run: RunId.of('run_accepted'),
          stacks: [],
        }),
        checks: null,
        at: NOW,
      }),
    );
    const recording = new RecordJudgeSpend(
      partial<ChangeJudgePort>({
        roundOf: (session) =>
          ChangeJudgingRound.of({
            runId: RunId.of(session.key),
            judging: OWN_WORK_ATTEMPT,
            attempt: 1,
          }),
      }),
      partial<PairJudgePort>({ roundOf: () => null }),
      partial<ReplayRepository>({
        ranAs: async () => null,
        find: async (id) => (id.equals(calibrating.id) ? calibrating : null),
      }),
      memory.judgeSpendRepository,
      partial<ClockPort>({ now: () => NOW }),
      memory.proposalRepository,
      memory.proposalSpendRepository,
      memory.replaySpendRepository,
      memory.ownWorkRepository,
    );

    await recording.spent(spent('replays.change-judge', sentBack.value, 0.04));
    await recording.spent(
      spent('replays.change-judge', 'run_never_asked', 0.04),
    );

    const spends = await memory.replaySpendRepository.ofReplays([
      calibrating.id,
    ]);

    expect(spends.map((each) => each.spent)).toEqual([Money.of(0.04, 'USD')]);
  });
});
