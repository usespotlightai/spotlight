// A station whose replays are kept in memory, with the real calibration service over them. The oracles of
// calibrations share it.
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import {
  calibrationsFor,
  FakeSuppliers,
  InMemoryReplays,
  snapshotsFor,
} from '@replays/application/services/replays.fake-spec';
import { StopReplaysOfChangedJudge } from '@replays/application/services/stop-replays-of-changed-judge.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import {
  aSet,
  BY,
  endOf,
  FINGERPRINT,
  later,
  LIVE_HASHES,
  measuresOf,
  PASSED,
  REFERENCE_MET,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const SET = aSet(12);

export const TRANSACTION = {
  inTransaction: <T>(work: () => Promise<T>): Promise<T> => work(),
};

const ANOTHER_JUDGE = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'claude-fable-5',
  effort: 'high',
});

export interface LiveConfig {
  readonly agent: 1 | 2;
  readonly claims: 1 | 2;
  // The judge of the team; none while the team has not set one.
  readonly judge: 1 | 2 | 'none';
}

const hexOf = (...parts: readonly number[]): string =>
  parts.join('').padEnd(64, '0');

interface Ran {
  readonly cost?: number;
  // The most runs that go out, when not all.
  readonly runs?: number;
  readonly failing?: readonly string[];
  // Its end is not heard yet.
  readonly unheard?: boolean;
}

const judged = (replay: Replay, run: RunId, cost: number, at: Date): Replay =>
  replay
    .recordRunEnd(run, endOf('completed'))
    .recordReview(run, PASSED, null, at)
    .measure(run, measuresOf(cost), at)
    .recordVerdict(run, REFERENCE_MET, at);

export class CalibratedStation {
  readonly memory = new InMemoryReplays();
  readonly suppliers = new FakeSuppliers();
  readonly calibrations: ReplayCalibrations;
  readonly judges = judgesReading(() =>
    this.live.judge === 'none'
      ? { status: 'unset' }
      : {
          status: 'set',
          judge: this.live.judge === 1 ? A_JUDGE : ANOTHER_JUDGE,
          profile: A_JUDGE_PROFILE,
        },
  );
  live: LiveConfig = { agent: 1, claims: 1, judge: 1 };

  private minute = 0;
  private started = 0;

  constructor() {
    this.calibrations = calibrationsFor(
      this.memory,
      this.suppliers,
      CalibrationStandard.of({}),
      undefined,
      this.judges,
    );
    // The team's judge is a part of the rubric version, as in station-identity.ts, and not of the fingerprint.
    this.suppliers.candidates.live = async () => ({
      lineKey: 'delivery',
      fingerprint: StationFingerprint.of(
        hexOf(this.live.agent, this.live.claims),
      ),
      agentFingerprint: StationFingerprint.of(hexOf(this.live.agent)),
      scoring: CandidateScoring.of({
        checksChanges: false,
        judge: JudgeCriteria.of({ claims: ['It works.'] }),
        rubricVersion: RubricVersion.of(
          hexOf(
            this.live.claims,
            this.live.judge === 'none' ? 0 : this.live.judge,
          ),
        ),
      }),
      hashes: LIVE_HASHES,
    });
  }

  // The replay_check ceiling that the line writes.
  writes(ceiling: number): void {
    this.suppliers.lines.threshold = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling,
      currency: 'USD',
      minGain: 0.05,
    });
  }

  nextMinute(): Date {
    this.minute += 1;

    return later(this.minute * 60_000);
  }

  // A calibration by the live config, a person's unless it is a search's seed.
  async calibration(
    set: ReplaySet = SET,
    searchId: SearchId | null = null,
  ): Promise<Replay> {
    const candidate = await snapshotsFor(this.memory, this.suppliers).taken(
      set,
    );

    this.started += 1;

    const replay = Replay.start({
      judge: this.live.judge === 2 ? ANOTHER_JUDGE : A_JUDGE,
      id: ReplayId.of(`calibration_${this.started}`),
      set: set.snapshot,
      candidate: candidate.asReplayed,
      baseline: false,
      ceiling: Money.ceiling(100, 'USD'),
      calibration: true,
      repeats: 2,
      at: this.nextMinute(),
      by: BY,
      ...(searchId ? { searchId } : {}),
    });

    await this.memory.replayRepository.add(replay);

    return replay;
  }

  // Its runs go out one at a time, each judged before the next, until it stops dispatching.
  async runs(id: ReplayId, ran: Ran = {}): Promise<Replay> {
    let replay = await this.replay(id);

    for (let left = ran.runs ?? 100; left > 0 && replay.isDispatching;) {
      const before = replay;
      const at = this.nextMinute();

      left -= 1;
      replay = before.reserving(
        [0],
        () => RunId.of(`${id.value}_run_${this.minute}`),
        at,
      );

      const entry = replay.occupying[0];
      const run = entry.run;

      if (!run) {
        throw new Error('no run went out');
      }

      replay = replay
        .confirm(run, FINGERPRINT, at)
        .recordRunEnd(
          run,
          endOf(
            ran.failing?.includes(entry.original.value) === true
              ? 'failed'
              : 'completed',
          ),
        )
        .recordReview(run, PASSED, null, at)
        .measure(run, measuresOf(ran.cost ?? 0.1), at)
        .recordVerdict(run, REFERENCE_MET, at);
    }

    await this.memory.replayRepository.save(replay);
    if (ran.unheard !== true) {
      await this.told(replay);
    }

    return replay;
  }

  // All its runs are out at once, and those before the last one spend all of its ceiling.
  async lastRunOut(id: ReplayId): Promise<void> {
    const waiting = await this.replay(id);
    const at = this.nextMinute();
    let order = 0;
    let replay = waiting.reserving(
      waiting.entries.map((_entry, slot) => slot),
      () => {
        order += 1;

        return RunId.of(`${id.value}_run_${this.minute}_${order}`);
      },
      at,
    );
    const out = replay.runsInFlight;
    const cost = replay.ceiling.amount / (out.length - 1);

    for (const run of out) {
      replay = replay.confirm(run, FINGERPRINT, at);
    }
    for (const run of out.slice(0, -1)) {
      replay = judged(replay, run, cost, at);
    }

    await this.memory.replayRepository.save(replay);
  }

  async comesIn(id: ReplayId): Promise<void> {
    let replay = await this.replay(id);
    const at = this.nextMinute();

    for (const run of replay.runsInFlight) {
      replay = judged(replay, run, 0.1, at);
    }

    await this.memory.replayRepository.save(replay);
    await this.told(replay);
  }

  async stops(id: ReplayId): Promise<Replay> {
    const stopped = (await this.replay(id)).stopCalibration(
      this.nextMinute(),
      BY,
    );

    await this.memory.replayRepository.save(stopped);
    await this.told(stopped);

    return stopped;
  }

  // The station's replays hear that the team has another judge.
  async hearsJudgeChange(): Promise<void> {
    await new StopReplaysOfChangedJudge(
      this.memory.replayRepository,
      {
        runningReplays: async () => [],
        locked: async () => null,
        save: async () => {},
      },
      this.judges,
      TRANSACTION,
      { now: () => this.nextMinute(), sleep: async () => {} },
    ).judgeChanged(STATION.teamId);
  }

  async replay(id: ReplayId): Promise<Replay> {
    const found = await this.memory.replayRepository.find(id);

    if (!found) {
      throw new Error(`no replay ${id.value}`);
    }

    return found;
  }

  async told(replay: Replay): Promise<void> {
    if (replay.endedAt) {
      await this.calibrations.replayEnded(
        new ReplayEnded(
          replay.id,
          STATION.workspaceId,
          replay.searchId,
          replay.current === 'stopped' ? 'stopped' : 'finished',
        ),
      );
    }
  }
}
