import type { InsightsPort } from '@replays/application/ports/insights.port';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { ReplayRunDispatching } from '@replays/application/services/replay-run-dispatch.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  type OracleAnswered,
  oracleAnswerOf,
} from '@replays/domain/services/oracle-answer';
import { oracleCeilingOf } from '@replays/domain/services/oracle-ceiling';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { judgeIfSet } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class StartOracleReplay {
  constructor(
    private readonly sets: ReplaySetRepository,
    private readonly replays: ReplayRepository,
    private readonly candidates: CandidateRepository,
    private readonly searches: SearchRepository,
    private readonly configs: StationConfigs,
    private readonly replayRuns: ReplayRunDispatching,
    private readonly insights: InsightsPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly judges: JudgesPort,
  ) {}

  async baselineEnded(event: ReplayEnded): Promise<void> {
    if (event.state !== 'finished') {
      return;
    }

    const baseline = await this.replays.find(event.replayId);
    const live = baseline && (await this.candidates.find(baseline.candidateId));

    if (!baseline || !live?.isLive || !baseline.isOracleReference) {
      return;
    }

    if (!(await this.stillLive(baseline, live.fingerprint))) {
      return;
    }

    const set = await this.sets.find(baseline.setId);
    const answered = set && (await this.answeredIn(set, baseline.originals));

    if (
      !set ||
      set.isAtGoneStation ||
      answered?.length === undefined ||
      answered.length === 0
    ) {
      return;
    }

    const search = baseline.searchId
      ? await this.searches.find(baseline.searchId)
      : null;
    const ceiling = oracleCeilingOf(baseline, search);

    if (!ceiling) {
      return;
    }

    const oracle = Candidate.oracleOf(live, {
      id: CandidateId.of(this.ids.generate()),
      at: this.clock.now(),
    });

    await this.transaction.inTransaction(() => this.candidates.add(oracle));

    let started = false;

    try {
      started = await this.transaction.inTransaction(async () => {
        const locked = await this.sets.locked(set.id);
        const against = await this.replays.find(baseline.id);
        const answers = locked
          ? answered.filter((each) => locked.includes(each.run))
          : [];

        if (
          !locked ||
          !against ||
          locked.isAtGoneStation ||
          answers.length === 0 ||
          (await this.hasOracle(locked, live.fingerprint, against)) ||
          !(await this.stillLive(baseline, live.fingerprint))
        ) {
          return false;
        }

        // Held judging skips the start rather than failing the event; nothing asks for it again.
        const judge = judgeIfSet(await this.judges.of(locked.station.teamId));

        if (!judge) {
          return false;
        }

        await this.replays.add(
          Replay.start({
            judge,
            id: ReplayId.of(this.ids.generate()),
            set: locked.snapshot,
            candidate: oracle.asReplayed,
            baseline: false,
            ceiling,
            repeats: baseline.repeats,
            oracle: {
              answers,
              against: against.asOracleReference,
              live: live.asReplayed,
            },
            ...(baseline.unpricedRate
              ? { unpricedRate: baseline.unpricedRate }
              : {}),
            at: oracle.createdAt,
            by: ChangeActor.spotlight(locked.workspaceId),
          }),
        );

        return true;
      });
    } finally {
      if (!started) {
        await this.transaction.inTransaction(() =>
          this.candidates.save(oracle.delete()),
        );
      }
    }
  }

  private async stillLive(
    baseline: Replay,
    fingerprint: StationFingerprint,
  ): Promise<boolean> {
    const current = await this.configs.live(
      baseline.station.lineId,
      baseline.station.stationId,
    );

    return current?.fingerprint.equals(fingerprint) ?? false;
  }

  private async answeredIn(
    set: ReplaySet,
    replayed: readonly RunId[],
  ): Promise<readonly OracleAnswered[]> {
    const runs = set.entries
      .map((each) => each.runId)
      .filter((run) => replayed.some((each) => each.equals(run)));
    const turned = await this.insights.originalOutcomes(runs);
    const queries = runs.flatMap((run) => {
      const answer = oracleAnswerOf(turned.get(run.value));

      return answer ? [{ run, answer }] : [];
    });
    const answerable = await this.replayRuns.answerable(queries);

    return queries.filter((each) =>
      answerable.some((run) => run.equals(each.run)),
    );
  }

  private async hasOracle(
    set: ReplaySet,
    fingerprint: StationFingerprint,
    baseline: Replay,
  ): Promise<boolean> {
    const valid = (await this.replays.ofSet(set.id)).filter((each) =>
      each.leavesNoOracleAfter(baseline),
    );
    const candidates = await this.candidates.findMany(
      valid.map((each) => each.candidateId),
    );

    return candidates.some(
      (each) => each.isOracle && !each.isStaleAgainst(fingerprint),
    );
  }
}
