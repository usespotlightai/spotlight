import type { ConfigChangeCommitsPort } from '@insights/application/ports/config-change-commits.port';
import type { ConfigChangeOutcomeLocksPort } from '@insights/application/ports/config-change-outcome-locks.port';
import type {
  ChangeAtStation,
  ConfigChangeRuns,
  ConfigChangeRunsPort,
  RunStart,
} from '@insights/application/ports/config-change-runs.port';
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import { stationConfigPullRequestsInMemory } from '@insights/application/ports/station-config-pull-requests.fake-spec';
import { ConfigChangeOutcomes } from '@insights/application/services/config-change-outcomes.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import {
  type CommentPlace,
  ConfigChangeOutcomeComment,
} from '@insights/domain/aggregates/config-change-outcome-comment.aggregate';
import { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import type { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { RunRecordEnded } from '@insights/domain/events/run-record-ended.event';
import { ConfigChangeOutcomeVersionConflictError } from '@insights/domain/exceptions/config-change-outcome-version-conflict.error';
import type { ConfigChangeOutcomeCommentRepository } from '@insights/domain/repositories/config-change-outcome-comment.repository';
import type {
  ConfigChangeOutcomeRepository,
  GoverningConfig,
} from '@insights/domain/repositories/config-change-outcome.repository';
import type { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import type { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';
import {
  factOf,
  RunRecordsInMemory,
  StationFactsInMemory,
} from '@insights/runs.fake-spec';
import { inScope } from '@insights/scoped.fake-spec';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const startOf = (outcome: ConfigChangeOutcome) => ({
  at: outcome.change.tookEffectAt.getTime(),
  runId: outcome.change.firstRunId.value,
});

const compared = (
  one: { at: number; runId: string },
  other: { at: number; runId: string },
): number =>
  one.at - other.at ||
  (one.runId < other.runId ? -1 : one.runId > other.runId ? 1 : 0);

const configStart = (config: GoverningConfig) => ({
  at: config.beganAt.getTime(),
  runId: config.runId.value,
});

export class ConfigChangeOutcomesInMemory implements ConfigChangeOutcomeRepository {
  readonly stored = new Map<string, ConfigChangeOutcome>();
  readonly events: DomainEvent[] = [];

  async find(
    outcomeId: ConfigChangeOutcomeId,
  ): Promise<ConfigChangeOutcome | null> {
    return this.stored.get(outcomeId.value) ?? null;
  }

  async nextDueJob(now: Date): Promise<ConfigChangeOutcome | null> {
    return (
      [...this.stored.values()].find(
        (each) => each.link.job?.isDue(now) === true,
      ) ?? null
    );
  }

  async dueRemeasures(
    now: Date,
    max: number,
  ): Promise<readonly ConfigChangeOutcomeId[]> {
    return [...this.stored.values()]
      .flatMap((each) =>
        each.remeasureAt !== null && each.remeasureAt <= now
          ? [{ at: each.remeasureAt.getTime(), id: each.id }]
          : [],
      )
      .sort((one, other) => one.at - other.at)
      .slice(0, max)
      .map((each) => each.id);
  }

  async startedBy(
    stationId: StationId,
    firstRunId: RunId,
  ): Promise<ConfigChangeOutcome | null> {
    return (
      this.atStation(stationId).find((each) =>
        each.change.firstRunId.equals(firstRunId),
      ) ?? null
    );
  }

  async linkedTo(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<readonly ConfigChangeOutcome[]> {
    return [...this.stored.values()]
      .filter(
        (each) =>
          each.station.workspaceId.equals(workspaceId) &&
          each.pullRequest?.equals(pullRequest) === true,
      )
      .sort((one, other) => compared(startOf(one), startOf(other)));
  }

  async collectingAt(
    stationId: StationId,
  ): Promise<readonly ConfigChangeOutcome[]> {
    return this.atStation(stationId).filter((each) => each.closing === null);
  }

  async governing(
    config: GoverningConfig,
  ): Promise<ConfigChangeOutcome | null> {
    const started = this.atStation(config.stationId).filter(
      (each) => compared(startOf(each), configStart(config)) <= 0,
    );
    const latest = itemAt(started, started.length - 1);

    return latest?.change.after === config.fingerprint ? latest : null;
  }

  async nextStarting(
    config: GoverningConfig,
  ): Promise<ConfigChangeOutcome | null> {
    return (
      this.atStation(config.stationId).find(
        (each) => compared(startOf(each), configStart(config)) > 0,
      ) ?? null
    );
  }

  async previousStarting(
    config: GoverningConfig,
  ): Promise<ConfigChangeOutcome | null> {
    const earlier = this.atStation(config.stationId).filter(
      (each) => compared(startOf(each), configStart(config)) < 0,
    );

    return itemAt(earlier, earlier.length - 1) ?? null;
  }

  async tookEffectWithin(team: {
    readonly workspaceId: WorkspaceId;
    readonly teamId: TeamId;
    readonly from: Date;
    readonly to: Date;
  }): Promise<readonly ConfigChangeOutcome[]> {
    return [...this.stored.values()]
      .filter(
        (each) =>
          each.station.workspaceId.equals(team.workspaceId) &&
          each.station.teamId.equals(team.teamId) &&
          each.change.tookEffectAt >= team.from &&
          each.change.tookEffectAt < team.to,
      )
      .sort((one, other) => compared(startOf(other), startOf(one)));
  }

  async add(outcome: ConfigChangeOutcome): Promise<void> {
    if (this.stored.has(outcome.id.value)) {
      throw new ConfigChangeOutcomeVersionConflictError(outcome.id.value);
    }
    this.events.push(...outcome.pullEvents());
    this.stored.set(outcome.id.value, outcome);
  }

  async save(outcome: ConfigChangeOutcome): Promise<void> {
    if (this.stored.get(outcome.id.value)?.version !== outcome.version) {
      throw new ConfigChangeOutcomeVersionConflictError(outcome.id.value);
    }
    if (outcome.isDeleted) {
      this.stored.delete(outcome.id.value);
      return;
    }
    this.events.push(...outcome.pullEvents());
    this.stored.set(
      outcome.id.value,
      ConfigChangeOutcome.rehydrate({
        id: outcome.id,
        station: outcome.station,
        change: outcome.change,
        link: outcome.link,
        collected: outcome.collected,
        stage: outcome.stage,
        version: outcome.version + 1,
      }),
    );
  }

  async ofScope(
    scope: DeletionScope,
    max: number,
  ): Promise<readonly ConfigChangeOutcome[]> {
    return inScope(
      this.stored,
      scope,
      (each) => ({
        workspaceId: each.station.workspaceId,
        teamId: each.station.teamId,
      }),
      max,
    );
  }

  private atStation(stationId: StationId): readonly ConfigChangeOutcome[] {
    return [...this.stored.values()]
      .filter((each) => each.station.stationId.equals(stationId))
      .sort((one, other) => compared(startOf(one), startOf(other)));
  }
}

const factStart = (fact: RunFact) => ({
  at: fact.end.beganAt.getTime(),
  runId: fact.runId.value,
});

class ConfigChangeRunsInMemory implements ConfigChangeRunsPort {
  constructor(private readonly facts: () => Promise<readonly RunFact[]>) {}

  async firstAfter(start: RunStart): Promise<RunFact | null> {
    const from = { at: start.beganAt.getTime(), runId: start.runId.value };

    return (
      (await this.configRuns(start)).find(
        (each) => compared(factStart(each), from) > 0,
      ) ?? null
    );
  }

  private async configRuns(at: {
    readonly teamId: TeamId;
    readonly stationId: StationId;
  }): Promise<readonly RunFact[]> {
    return (await this.facts())
      .filter(
        (each) =>
          each.end.location.teamId.equals(at.teamId) &&
          each.end.location.stationId.equals(at.stationId) &&
          each.end.ranAConfig,
      )
      .sort((one, other) => compared(factStart(one), factStart(other)));
  }

  async around(at: ChangeAtStation, max: number): Promise<ConfigChangeRuns> {
    const change = {
      at: at.change.tookEffectAt.getTime(),
      runId: at.change.firstRunId.value,
    };
    const configRuns = await this.configRuns(at);
    const next = configRuns.find(
      (each) =>
        each.end.agentFingerprint !== at.change.after &&
        compared(factStart(each), change) > 0,
    );
    const previous = [...configRuns]
      .reverse()
      .find(
        (each) =>
          each.end.agentFingerprint !== at.change.before &&
          compared(factStart(each), change) < 0,
      );

    return {
      after: configRuns
        .filter(
          (each) =>
            each.countsForItsStation &&
            each.end.agentFingerprint === at.change.after &&
            compared(factStart(each), change) >= 0 &&
            (!next || compared(factStart(each), factStart(next)) < 0),
        )
        .slice(0, max),
      before: configRuns
        .filter(
          (each) =>
            each.countsForItsStation &&
            each.end.agentFingerprint === at.change.before &&
            compared(factStart(each), change) < 0 &&
            (!previous || compared(factStart(each), factStart(previous)) > 0),
        )
        .reverse()
        .slice(0, max),
      restored: configRuns
        .filter(
          (each) =>
            each.countsForItsStation &&
            each.end.agentFingerprint === at.change.after &&
            compared(factStart(each), change) < 0,
        )
        .reverse()
        .slice(0, max),
      superseded: next !== undefined,
    };
  }
}

const placeKey = (place: CommentPlace): string =>
  `${place.workspaceId.value} ${place.pullRequest.value}`;

export class ConfigChangeOutcomeCommentsInMemory implements ConfigChangeOutcomeCommentRepository {
  readonly stored = new Map<string, ConfigChangeOutcomeComment>();

  constructor(private readonly outcomes = new ConfigChangeOutcomesInMemory()) {}

  async ofScope(
    scope: DeletionScope,
    max: number,
  ): Promise<readonly ConfigChangeOutcomeComment[]> {
    const linked = [...this.outcomes.stored.values()].map((each) => ({
      workspaceId: each.station.workspaceId.value,
      pullRequest: each.pullRequest?.value,
    }));

    return [...this.stored.values()]
      .filter(
        ({ place }) =>
          place.workspaceId.equals(scope.workspaceId) &&
          (scope.kind === 'workspace' ||
            !linked.some(
              (each) =>
                each.workspaceId === place.workspaceId.value &&
                each.pullRequest === place.pullRequest.value,
            )),
      )
      .slice(0, max);
  }

  async find(place: CommentPlace): Promise<ConfigChangeOutcomeComment | null> {
    return this.stored.get(placeKey(place)) ?? null;
  }

  async due(now: Date, max: number): Promise<readonly CommentPlace[]> {
    return [...this.stored.values()]
      .filter((each) => each.isDue(now))
      .slice(0, max)
      .map((each) => each.place);
  }

  async add(comment: ConfigChangeOutcomeComment): Promise<void> {
    const key = placeKey(comment.place);

    if (this.stored.has(key)) {
      throw new ConfigChangeOutcomeVersionConflictError(key);
    }
    this.stored.set(key, comment);
  }

  async save(comment: ConfigChangeOutcomeComment): Promise<void> {
    const key = placeKey(comment.place);

    if (this.stored.get(key)?.version !== comment.version) {
      throw new ConfigChangeOutcomeVersionConflictError(key);
    }
    if (comment.isDeleted) {
      this.stored.delete(key);
      return;
    }
    this.stored.set(
      key,
      ConfigChangeOutcomeComment.rehydrate({
        ...comment.place,
        requests: comment.requests,
        job: comment.job,
        version: comment.version + 1,
      }),
    );
  }
}

export class ConfigChangeOutcomeLocksInMemory implements ConfigChangeOutcomeLocksPort {
  readonly #held = new Map<string, Promise<unknown>>();
  readonly #working = new Set<string>();

  holdsPullRequest(place: CommentPlace): boolean {
    return this.#working.has(
      `pull request ${place.workspaceId.value} ${place.pullRequest.value}`,
    );
  }

  atStation<T>(stationId: StationId, work: () => Promise<T>): Promise<T> {
    return this.locked(`station ${stationId.value}`, work);
  }

  atPullRequest<T>(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.locked(
      `pull request ${workspaceId.value} ${pullRequest.value}`,
      work,
    );
  }

  private locked<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = this.#held.get(key) ?? Promise.resolve();
    const held = async (): Promise<T> => {
      this.#working.add(key);
      try {
        return await work();
      } finally {
        this.#working.delete(key);
      }
    };
    const done = before.then(held, held);
    this.#held.set(
      key,
      done.catch(() => undefined),
    );

    return done;
  }
}

export interface OutcomesAtStation {
  readonly records: RunRecordsInMemory;
  readonly outcomes: ConfigChangeOutcomesInMemory;
  readonly pullRequests: ReturnType<typeof stationConfigPullRequestsInMemory>;
  readonly service: ConfigChangeOutcomes;
  readonly locks: ConfigChangeOutcomeLocksPort;
  readonly clock: ClockPort;
  ended(record: RunRecord): Promise<void>;
  movedTo(at: Date): void;
}

export const configChangeOutcomesOf = ({
  locks = new ConfigChangeOutcomeLocksInMemory(),
  commits = { appliedWithin: async () => null },
  now,
}: {
  readonly locks?: ConfigChangeOutcomeLocksPort;
  readonly commits?: ConfigChangeCommitsPort;
  readonly now: Date;
}): OutcomesAtStation => {
  const records = new RunRecordsInMemory();
  const facts = new StationFactsInMemory(records);
  const outcomes = new ConfigChangeOutcomesInMemory();
  const pullRequests = stationConfigPullRequestsInMemory();
  let id = 0;
  let current = now;
  const clock: ClockPort = { now: () => current, sleep: async () => undefined };
  const service = new ConfigChangeOutcomes(
    {
      outcomes,
      facts,
      runs: new ConfigChangeRunsInMemory(() => facts.facts()),
      followUps: { countedIn: async (spans) => spans.map(() => 0) },
      pullRequests,
      commits,
    },
    new FactRecorder(deletionsInMemory()),
    locks,
    { generate: () => `outcome_${++id}` },
    clock,
  );

  return {
    records,
    outcomes,
    pullRequests,
    service,
    locks,
    clock,
    movedTo: (at) => {
      current = at;
    },
    ended: (record) =>
      service.runEnded(
        new RunRecordEnded(
          record.runId,
          record.workspaceId,
          factOf(record).end.location,
        ),
      ),
  };
};
