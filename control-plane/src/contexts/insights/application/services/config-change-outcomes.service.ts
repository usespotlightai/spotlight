import type { ConfigChangeCommitsPort } from '@insights/application/ports/config-change-commits.port';
import type { ConfigChangeOutcomeLocksPort } from '@insights/application/ports/config-change-outcome-locks.port';
import type { ConfigChangeRunsPort } from '@insights/application/ports/config-change-runs.port';
import type { FollowUpsPort } from '@insights/application/ports/follow-ups.port';
import type { StationConfigPullRequestsPort } from '@insights/application/ports/station-config-pull-requests.port';
import type { StationFactsPort } from '@insights/application/ports/station-facts.port';
import type { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import type { PullRequestRecordClosed } from '@insights/domain/events/pull-request-record-closed.event';
import type { RunOutcomeChanged } from '@insights/domain/events/run-outcome-changed.event';
import type { RunRecordEnded } from '@insights/domain/events/run-record-ended.event';
import type {
  ConfigChangeOutcomeRepository,
  GoverningConfig,
} from '@insights/domain/repositories/config-change-outcome.repository';
import type {
  MeasuredRun,
  WindowRun,
} from '@insights/domain/services/change-outcome-verdicts';
import type { ConfigIntervalBound } from '@insights/domain/services/config-intervals';
import {
  followUpSpanOf,
  verdictWaitEnd,
  measuredRunOf,
} from '@insights/domain/services/measured-runs';
import { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import type { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { FactOwner } from '@insights/domain/value-objects/fact-owner.vo';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const RUNS_READ = 200;

interface ConfigRun {
  readonly fact: RunFact;
  readonly fingerprint: ConfigFingerprint;
}

const configRunOf = (fact: RunFact | undefined): ConfigRun | null => {
  const fingerprint = fact?.end.agentFingerprint ?? null;

  return fact && fact.end.ranAConfig && fingerprint !== null
    ? { fact, fingerprint }
    : null;
};

const orderedAt = (fact: RunFact): Date =>
  fact.end.queuedAt ?? fact.end.beganAt;

const governingOf = ({ fact, fingerprint }: ConfigRun): GoverningConfig => ({
  stationId: fact.end.location.stationId,
  fingerprint,
  beganAt: fact.end.beganAt,
  runId: fact.runId,
});

export interface ConfigChangeOutcomeSources {
  readonly outcomes: ConfigChangeOutcomeRepository;
  readonly facts: StationFactsPort;
  readonly runs: ConfigChangeRunsPort;
  readonly followUps: FollowUpsPort;
  readonly pullRequests: StationConfigPullRequestsPort;
  readonly commits: ConfigChangeCommitsPort;
}

export class ConfigChangeOutcomes {
  constructor(
    private readonly sources: ConfigChangeOutcomeSources,
    private readonly recorder: FactRecorder,
    private readonly locks: ConfigChangeOutcomeLocksPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async runEnded(event: RunRecordEnded): Promise<void> {
    const run = configRunOf(
      firstOf(await this.sources.facts.ofRuns([event.runId])),
    );

    if (run) {
      await this.withinTeam(run.fact, async () => {
        await this.followed(run);
        await this.collectingRemeasured(run);
      });
    }
  }

  async remeasureDue(outcomeId: ConfigChangeOutcomeId): Promise<void> {
    const found = await this.sources.outcomes.find(outcomeId);

    if (!found) {
      return;
    }

    await this.locks.atStation(found.station.stationId, async () => {
      const outcome = await this.sources.outcomes.find(outcomeId);
      const due = outcome?.remeasureAt ?? null;

      if (outcome && due !== null && due <= this.clock.now()) {
        await this.measure(outcome);
      }
    });
  }

  async outcomeChanged(event: RunOutcomeChanged): Promise<void> {
    const run = configRunOf(
      firstOf(await this.sources.facts.ofRuns([event.runId])),
    );

    if (run) {
      await this.withinTeam(run.fact, () => this.remeasured(run));
    }
  }

  async pullRequestClosed(event: PullRequestRecordClosed): Promise<void> {
    const runs = (await this.sources.facts.ofTasks([event.taskId])).flatMap(
      (fact) => {
        const run = configRunOf(fact);
        return run ? [run] : [];
      },
    );
    const measured = new Set<string>();

    for (const run of runs) {
      const outcome = await this.sources.outcomes.governing(governingOf(run));

      if (!outcome || measured.has(outcome.id.value)) {
        continue;
      }

      measured.add(outcome.id.value);
      await this.withinTeam(run.fact, () => this.remeasured(run));
    }
  }

  private async withinTeam(
    fact: RunFact,
    work: () => Promise<void>,
  ): Promise<void> {
    await this.locks.atStation(fact.end.location.stationId, async () => {
      const owner = FactOwner.of(fact.workspaceId, {
        teamId: fact.end.location.teamId,
      });

      if (await this.recorder.admits(owner)) {
        await work();
      }
    });
  }

  private async followed(run: ConfigRun): Promise<void> {
    const previous = await this.configRunBefore(run.fact.end.location.teamId, {
      stationId: run.fact.end.location.stationId,
      from: run.fact.end.beganAt,
      fromRun: run.fact.runId,
    });

    if (!previous || previous.fingerprint === run.fingerprint) {
      await this.remeasured(run);
    } else {
      await this.changed(previous, run);
    }

    const next = configRunOf(
      (await this.sources.runs.firstAfter({
        teamId: run.fact.end.location.teamId,
        stationId: run.fact.end.location.stationId,
        beganAt: run.fact.end.beganAt,
        runId: run.fact.runId,
      })) ?? undefined,
    );

    if (next && next.fingerprint !== run.fingerprint) {
      await this.changed(run, next);
    }
  }

  private async configRunBefore(
    teamId: TeamId,
    bound: ConfigIntervalBound,
  ): Promise<ConfigRun | null> {
    return configRunOf(
      firstOf(await this.sources.facts.lastConfigRunsBefore(teamId, [bound])),
    );
  }

  private async changed(previous: ConfigRun, run: ConfigRun): Promise<void> {
    const outcome =
      (await this.sources.outcomes.startedBy(
        run.fact.end.location.stationId,
        run.fact.runId,
      )) ?? (await this.laterStartOf(run));

    if (!outcome) {
      return this.open(run, previous);
    }

    const started = outcome.startedAfter(previous.fingerprint, {
      runId: run.fact.runId,
      beganAt: run.fact.end.beganAt,
    });

    return this.measure(started, started !== outcome);
  }

  private async laterStartOf(
    run: ConfigRun,
  ): Promise<ConfigChangeOutcome | null> {
    const later = await this.sources.outcomes.nextStarting(governingOf(run));

    if (!later || later.change.after !== run.fingerprint) {
      return null;
    }

    const previous = await this.configRunBefore(later.station.teamId, {
      stationId: later.station.stationId,
      from: later.change.tookEffectAt,
      fromRun: later.change.firstRunId,
    });

    return previous?.fingerprint === run.fingerprint ? later : null;
  }

  private async open(run: ConfigRun, previous: ConfigRun): Promise<void> {
    const { location } = run.fact.end;
    const station = {
      workspaceId: run.fact.workspaceId,
      teamId: location.teamId,
      lineId: location.lineId,
      stationId: location.stationId,
    };
    const proposed = run.fact.end.fingerprint;
    const pullRequest =
      proposed === null
        ? null
        : ((await this.sources.pullRequests.newestFor(station, [proposed])).get(
            proposed,
          ) ?? null);
    const commit =
      pullRequest === null
        ? await this.sources.commits.appliedWithin({
            stationId: location.stationId,
            after: orderedAt(previous.fact),
            upTo: orderedAt(run.fact),
          })
        : null;
    const opened = ConfigChangeOutcome.opened({
      id: ConfigChangeOutcomeId.of(this.ids.generate()),
      station,
      change: {
        before: previous.fingerprint,
        after: run.fingerprint,
        firstRunId: run.fact.runId,
        tookEffectAt: run.fact.end.beganAt,
      },
      pullRequest,
      commit,
    });

    await this.sources.outcomes.add(
      opened.measured(await this.sampleOf(opened), this.clock.now()),
    );
  }

  private async collectingRemeasured(run: ConfigRun): Promise<void> {
    for (const outcome of await this.sources.outcomes.collectingAt(
      run.fact.end.location.stationId,
    )) {
      await this.measure(outcome);
    }
  }

  private async remeasured(run: ConfigRun): Promise<void> {
    const outcome = await this.sources.outcomes.governing(governingOf(run));

    if (outcome) {
      await this.measure(outcome);
    }
  }

  private async measure(
    outcome: ConfigChangeOutcome,
    moved = false,
  ): Promise<void> {
    if (outcome.window !== 'collecting') {
      return;
    }

    const measured = outcome.measured(
      await this.sampleOf(outcome),
      this.clock.now(),
    );

    if (moved || measured !== outcome) {
      await this.sources.outcomes.save(measured);
    }
  }

  private async sampleOf(outcome: ConfigChangeOutcome) {
    const runs = await this.sources.runs.around(
      {
        teamId: outcome.station.teamId,
        stationId: outcome.station.stationId,
        change: outcome.change,
      },
      RUNS_READ,
    );

    const now = this.clock.now();
    const after = await this.windowOf(runs.after);
    const measuredOf = async (facts: readonly RunFact[]) =>
      (await this.windowOf(facts)).flatMap((each) =>
        each.measured ? [each.measured] : [],
      );

    return {
      before: await measuredOf(runs.before),
      restored: await measuredOf(runs.restored),
      after: after.map(({ fact, runId, beganAt, measured }) => ({
        runId,
        beganAt,
        measured,
        waitsUntil: measured === null ? verdictWaitEnd(fact, now) : null,
      })),
      superseded: runs.superseded,
    };
  }

  private async windowOf(
    facts: readonly RunFact[],
  ): Promise<readonly (Omit<WindowRun, 'waitsUntil'> & { fact: RunFact })[]> {
    const spans = facts.map(followUpSpanOf);
    const counted = spans.flatMap((span) => (span ? [span] : []));
    const counts = await this.sources.followUps.countedIn(counted);
    let at = 0;

    return facts.map((fact, index) => {
      const measured: MeasuredRun | null = spans[index]
        ? measuredRunOf(fact, counts[at++] ?? 0)
        : null;

      return { fact, runId: fact.runId, beganAt: fact.end.beganAt, measured };
    });
  }
}
