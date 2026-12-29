import { Canary } from '@replays/domain/aggregates/canary.aggregate';
import { CanaryRunningError } from '@replays/domain/exceptions/canary-running.error';
import { CanaryVersionConflictError } from '@replays/domain/exceptions/canary-version-conflict.error';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CanaryDecision } from '@replays/domain/services/canary-reading';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type {
  CanaryAim,
  CanaryPass,
} from '@replays/domain/value-objects/canary-state';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const OLD_LIVE = StationFingerprint.of('c'.repeat(64));
export const NEW_LIVE = StationFingerprint.of('d'.repeat(64));
export const PROPOSED = StationFingerprint.of('e'.repeat(64));

const STARTED = new Date('2026-12-10T12:00:00Z');
const ENDS = new Date('2026-12-24T12:00:00Z');
const READ = new Date('2026-12-16T12:00:00Z');

// A running canary on line_1, compared with the old live config.
export const canaryOf = (
  id: string,
  over: {
    basedOn?: StationFingerprint;
    stationId?: string;
    onPass?: CanaryPass;
    aim?: CanaryAim;
  } = {},
): Canary =>
  Canary.start({
    id: CanaryId.of(id),
    station: {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of(over.stationId ?? `station_${id}`),
    },
    pullRequestId: ConfigPullRequestId.of(`pr_${id}`),
    searchId: SearchId.of('search_1'),
    candidateId: CandidateId.of('candidate_1'),
    basedOn: over.basedOn ?? OLD_LIVE,
    proposing: PROPOSED,
    commit: 'commit_1',
    plan: {
      aim: over.aim ?? 'no-worse',
      share: 0.3,
      margin: 0.05,
      harmMargin: 0.05,
      alpha: 0.05,
      decidableBy: ENDS,
      endsAt: ENDS,
      onPass: over.onPass ?? 'merge',
      ceiling: 10,
      currency: 'USD',
    },
    approval: { by: 'review', login: 'octocat' },
    at: STARTED,
  });

export const readAs = (canary: Canary, decision: CanaryDecision): Canary =>
  canary.read(
    {
      live: { runs: 40, settled: 30, costed: 30, spent: 30 },
      variant: { runs: 30, settled: 25, costed: 25, spent: 25 },
      extraCost: 0,
      extraCostAtLeast: 0,
      guards: [],
      patternFrom: null,
      decision,
    },
    READ,
  );

// Saves by version, as the database does.
export class InMemoryCanaries implements CanaryRepository {
  readonly events: DomainEvent[] = [];

  readonly #rows = new Map<string, Canary>();

  constructor(...canaries: readonly Canary[]) {
    for (const each of canaries) {
      this.#rows.set(each.id.value, each);
    }
  }

  async find(id: CanaryId): Promise<Canary | null> {
    return this.#rows.get(id.value) ?? null;
  }

  async running(): Promise<readonly Canary[]> {
    return this.all().filter((each) => each.isRunning);
  }

  async runningAt(stationId: StationId): Promise<Canary | null> {
    return (
      (await this.running()).find((each) =>
        each.station.stationId.equals(stationId),
      ) ?? null
    );
  }

  async ofPullRequest(id: ConfigPullRequestId): Promise<readonly Canary[]> {
    return this.all().filter((each) => each.pullRequestId.equals(id));
  }

  async ofLineStartedSince(
    lineId: LineId,
    since: Date,
  ): Promise<readonly Canary[]> {
    return this.all().filter(
      (each) => each.station.lineId.equals(lineId) && each.startedAt >= since,
    );
  }

  async ofTeam(teamId: TeamId): Promise<readonly Canary[]> {
    return this.all().filter((each) => each.station.teamId.equals(teamId));
  }

  async add(added: Canary): Promise<void> {
    if (await this.runningAt(added.station.stationId)) {
      throw new CanaryRunningError(added.station.stationId.value);
    }

    this.events.push(...added.pullEvents());
    this.#rows.set(added.id.value, added);
  }

  async save(saved: Canary): Promise<void> {
    if (this.#rows.get(saved.id.value)?.version !== saved.version) {
      throw new CanaryVersionConflictError(saved.id.value);
    }

    this.events.push(...saved.pullEvents());

    if (saved.isDeleted) {
      this.#rows.delete(saved.id.value);
      return;
    }

    this.#rows.set(
      saved.id.value,
      Canary.rehydrate({
        id: saved.id,
        station: saved.station,
        pullRequestId: saved.pullRequestId,
        searchId: saved.searchId,
        candidateId: saved.candidateId,
        basedOn: saved.basedOn,
        proposing: saved.proposing,
        commit: saved.commit,
        plan: saved.plan,
        approval: saved.approval,
        startedAt: saved.startedAt,
        state: saved.current,
        end: saved.end,
        reading: saved.reading,
        readAt: saved.readAt,
        version: saved.version + 1,
      }),
    );
  }

  at(id: string): Canary {
    const row = this.#rows.get(id);

    if (!row) {
      throw new Error(`no canary ${id}`);
    }

    return row;
  }

  // The same canaries, for a transaction to change until it commits.
  copy(): InMemoryCanaries {
    const copied = new InMemoryCanaries(...this.all());

    copied.events.push(...this.events);

    return copied;
  }

  // Another writer saves the canary as it is, so its version moves on.
  touch(id: string): Promise<void> {
    return this.save(this.at(id));
  }

  // Each canary's ending, or its state while it has none.
  endings(): Readonly<Record<string, string>> {
    return Object.fromEntries(
      this.all().map((each) => [
        each.id.value,
        each.end?.because ?? each.current,
      ]),
    );
  }

  get stored(): readonly Canary[] {
    return this.all();
  }

  private all(): readonly Canary[] {
    return [...this.#rows.values()];
  }
}
