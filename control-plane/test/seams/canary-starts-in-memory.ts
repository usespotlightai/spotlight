import type {
  LineView,
  StationView,
} from '@lines/application/contracts/line-view.contract';
import { canaryTermsFor } from '@lines/application/ports/canary-terms.fake-spec';
// A line kept in memory at whose stations people, reviews and Spotlight start canaries at the same time, with the real services over it.
// Each of them goes on only when it is told to, up to its next call of a port. What a transaction writes is seen by the others once it commits, and one waits for the other's to end.
import type {
  LinesPort,
  StationPreview,
} from '@lines/application/ports/lines.port';
import { StationVariants } from '@lines/application/services/station-variants.service';
import { StationVariant } from '@lines/domain/aggregates/station-variant.aggregate';
import type { StationVariantRepository } from '@lines/domain/repositories/station-variant.repository';
import { StopCanaryHandler } from '@replays/application/commands/handlers/stop-canary.handler';
import { StopCanaryCommand } from '@replays/application/commands/stop-canary.command';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type { StationSettings } from '@replays/application/ports/lines.port';
import {
  InMemoryCanaries,
  NEW_LIVE,
  OLD_LIVE,
  PROPOSED,
} from '@replays/application/services/canaries.fake-spec';
import { ConcludeCanaries } from '@replays/application/services/conclude-canaries.service';
import { ReadCanaries } from '@replays/application/services/read-canaries.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import {
  InMemoryConfigPullRequests,
  InMemoryReplays,
  QUIET,
} from '@replays/application/services/replays.fake-spec';
import { SearchMonths } from '@replays/application/services/search-months.service';
import {
  type CanaryStart,
  StartCanary,
} from '@replays/application/services/start-canary.service';
import type { LiveConfig } from '@replays/application/services/station-configs.service';
import type { TeamAccess } from '@replays/application/services/team-access';
import type {
  Canary,
  CanaryApproval,
} from '@replays/domain/aggregates/canary.aggregate';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import { CanaryStarted } from '@replays/domain/events/canary-started.event';
import { BY, STATION } from '@replays/domain/replays.fake-spec';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CommitSha } from '@replays/domain/value-objects/commit-sha.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { LinesCanaryStations } from '@replays/infrastructure/acl/canary-stations.adapter';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const DAY = 24 * 60 * 60_000;

const AT = new Date('2026-12-16T12:00:00Z');

const MINUTE = 60_000;

// What one canary may spend over live, which the month holds while it runs.
const CEILING = 10;

export type Place = 'A' | 'B';

const PLACES: Record<Place, ReplayedStation> = {
  A: STATION,
  B: { ...STATION, stationId: StationId.of('station_other') },
};

const REPOSITORY = Repository.of('acme/platform');

const LEFT_BEHIND = 'canary_before';

const BLOCK = { key: 'build', name: 'Build', kind: 'work' };

const policyWith = (canaries: number): SearchPolicy =>
  SearchPolicy.of({
    enabled: true,
    monthlyCeiling: 50,
    canaryMonthlyCeiling: canaries * CEILING,
    currency: 'USD',
    ceiling: CEILING,
    periodMilliseconds: 1_000,
    onAlert: true,
    cooldownMilliseconds: 1_000,
    agent: null,
    iterations: 1,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
  });

const pullRequestAt = (id: string, station: ReplayedStation, number: number) =>
  ConfigPullRequest.pick({
    id: ConfigPullRequestId.of(id),
    searchId: SearchId.of('search_1'),
    candidateId: CandidateId.of('candidate_1'),
    station,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('terse'),
    lineKey: 'delivery',
    source: { repository: REPOSITORY, path: 'teams/core/delivery.tf' },
    at: AT,
    by: BY,
  })
    .commit(CommitSha.of('a'.repeat(40)), [], AT)
    .open(
      {
        url: PullRequestUrl.of(
          `https://github.com/acme/platform/pull/${number}`,
        ),
        number,
        hostId: 700 + number,
        repository: REPOSITORY,
        basedOn: OLD_LIVE,
        proposing: PROPOSED,
      },
      AT,
    );

interface Kept {
  readonly canaries: InMemoryCanaries;
  readonly variants: Map<string, StationVariant>;
}

class Database {
  committed: Kept = { canaries: new InMemoryCanaries(), variants: new Map() };
  writer: Session | null = null;
}

// One server at work on one thing.
class Session {
  private own: Kept | null = null;
  private goOn: (() => void) | null = null;
  private reached: () => void = () => {};

  constructor(
    private readonly database: Database,
    private readonly pauses: boolean,
  ) {}

  get kept(): Kept {
    return this.own ?? this.database.committed;
  }

  // It waits here until it is told to go on, unless it does all its work at once.
  readonly step = async (): Promise<void> => {
    if (!this.pauses) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.goOn = resolve;
      this.reached();
    });
  };

  readonly transaction: TransactionPort = {
    inTransaction: async (work) => {
      if (this.own) {
        return work();
      }

      await this.step();
      while (this.database.writer) {
        if (!this.pauses) {
          throw new Error('It would wait for a transaction that stands still.');
        }
        await this.step();
      }

      const { canaries, variants } = this.database.committed;

      this.database.writer = this;
      this.own = { canaries: canaries.copy(), variants: new Map(variants) };

      try {
        const done = await work();

        this.database.committed = this.own;

        return done;
      } finally {
        this.own = null;
        this.database.writer = null;
      }
    },
  };

  // Up to its next step, or to its end.
  async next(start: (() => Promise<void>) | null): Promise<void> {
    const stops = new Promise<void>((resolve) => {
      this.reached = resolve;
    });

    if (start) {
      void start().finally(() => {
        this.reached();
      });
    } else {
      this.goOn?.();
    }
    await stops;
  }

  // Its server dies: what it had not committed is lost.
  dies(): void {
    if (this.database.writer === this) {
      this.database.writer = null;
    }
  }
}

export interface Approval {
  readonly by: CanaryApproval['by'];
  readonly pullRequest: string;
}

const APPROVALS: Record<CanaryApproval['by'], CanaryApproval> = {
  person: { by: 'person', userId: UserId.of('user_1') },
  review: { by: 'review', login: 'octocat' },
  spotlight: { by: 'spotlight' },
};

interface Starting {
  readonly session: Session;
  begun: boolean;
  said: CanaryStart | string | null;
}

export class CanaryStations {
  private readonly database = new Database();
  private readonly pullRequests = new InMemoryConfigPullRequests();
  private readonly spending = new InMemoryReplays();
  private readonly startings: Starting[] = [];
  private readonly live: Record<Place, typeof OLD_LIVE> = {
    A: OLD_LIVE,
    B: OLD_LIVE,
  };
  private canaryOn = true;
  private made = 0;
  private told = 0;
  // A minute passes with whatever anybody does.
  private minutes = 0;
  private readonly clock = {
    now: () => new Date(AT.getTime() + this.minutes * MINUTE),
    sleep: async () => {},
  };
  private hearing: {
    readonly session: Session;
    readonly closedAt: Date;
    readonly pullRequest: string;
    begun: boolean;
    done: boolean;
  } | null = null;

  constructor(private readonly room: number) {
    for (const [at, [id, place]] of (
      [
        ['one', 'A'],
        ['two', 'A'],
        ['three', 'B'],
      ] as const
    ).entries()) {
      this.pullRequests.stored.set(
        id,
        pullRequestAt(id, PLACES[place], at + 1),
      );
    }
  }

  // An older version opened a variant, and its server died before it kept the canary.
  leftBehind(place: Place, ended: boolean): void {
    const { workspaceId, lineId, stationId } = PLACES[place];

    this.database.committed.variants.set(
      stationId.value,
      StationVariant.rehydrate({
        id: LEFT_BEHIND,
        workspaceId,
        lineId,
        stationId,
        block: BLOCK,
        share: 0.5,
        openedAt: new Date(AT.getTime() - 5 * DAY),
        endsAt: new Date(AT.getTime() + (ended ? -DAY : DAY)),
        version: 0,
      }),
    );
  }

  // Someone approves a pull request, and the start goes on to where it next calls a port, or to its end.
  async goesOn(place: number, approval: Approval): Promise<void> {
    this.minutes += 1;

    const starting = (this.startings[place] ??= {
      session: new Session(this.database, true),
      begun: false,
      said: null,
    });

    if (starting.begun) {
      await starting.session.next(null);
      return;
    }

    starting.begun = true;
    await starting.session.next(async () => {
      try {
        starting.said = await this.startsWithin(starting.session).start(
          ConfigPullRequestId.of(approval.pullRequest),
          APPROVALS[approval.by],
        );
      } catch (error) {
        starting.said = String(error);
      }
    });
  }

  saidTo(place: number): CanaryStart | string | null {
    return this.startings[place]?.said ?? null;
  }

  dies(place: number): void {
    this.startings[place]?.session.dies();
  }

  async closes(pullRequest: string): Promise<void> {
    const closedAt = this.closesOnHost(pullRequest);

    await this.heard((session) =>
      this.concludesWithin(session).pullRequestClosed(
        ConfigPullRequestId.of(pullRequest),
        closedAt,
      ),
    );
  }

  // A person closes a pull request, and its event is not heard yet.
  closesUnheard(pullRequest: string): void {
    this.hearing = {
      closedAt: this.closesOnHost(pullRequest),
      session: new Session(this.database, true),
      pullRequest,
      begun: false,
      done: false,
    };
  }

  opensAgain(pullRequest: string): void {
    this.minutes += 1;
    this.onHost(pullRequest, (closed) => closed.reopened(this.clock.now()));
  }

  // The hearing of that close goes on to where it next calls a port, or to its end.
  async hearsClose(): Promise<void> {
    const { hearing } = this;

    if (!hearing || hearing.done) {
      return;
    }
    this.minutes += 1;
    if (hearing.begun) {
      await hearing.session.next(null);
    } else {
      hearing.begun = true;
      await hearing.session.next(async () => {
        await this.concludesWithin(hearing.session).pullRequestClosed(
          ConfigPullRequestId.of(hearing.pullRequest),
          hearing.closedAt,
        );
        hearing.done = true;
      });
    }
    // What follows from a canary it stopped is heard at once.
    if (this.hearing?.done === true && !this.database.writer) {
      await this.delivers();
    }
  }

  async liveChanges(place: Place): Promise<void> {
    this.live[place] = NEW_LIVE;
    await this.lineChanged();
  }

  async turnsCanariesOff(): Promise<void> {
    this.canaryOn = false;
    await this.lineChanged();
  }

  // A person stops the canary that runs at a station.
  async stops(place: Place): Promise<void> {
    const running = this.runningAt(place);

    if (!running) {
      return;
    }
    await this.heard(async (session) => {
      await new StopCanaryHandler(
        partial<ReplaysAccess>({
          forTeam: async () =>
            partial<TeamAccess>({ mayPlan: true, sees: () => true }),
        }),
        this.canariesWithin(session),
        this.clock,
      ).execute(
        new StopCanaryCommand(
          STATION.teamId.value,
          running.id.value,
          partial<Actor>({
            principal: partial<Principal>({ userId: UserId.of('user_2') }),
          }),
        ),
      );
    });
  }

  // Each event is delivered, also what follows from another one.
  async delivers(): Promise<void> {
    while (this.unheard.length > 0) {
      const [hears] = this.unheard.splice(0, 1);

      await hears(new Session(this.database, false));
    }
    for (; this.told < this.events.length; this.told += 1) {
      const event = this.events[this.told];
      const session = new Session(this.database, false);

      if (event instanceof CanaryStarted) {
        await this.concludesWithin(session).started(event);
        await this.readsWithin(session).started(event.canaryId);
      }
      if (event instanceof CanaryEnded) {
        await this.concludesWithin(session).ended(event);
      }
    }
  }

  runningAt(place: Place): Canary | null {
    return (
      this.canaries.find(
        (each) =>
          each.isRunning &&
          each.station.stationId.equals(PLACES[place].stationId),
      ) ?? null
    );
  }

  variantAt(place: Place): string | null {
    return (
      this.database.committed.variants.get(PLACES[place].stationId.value)?.id ??
      null
    );
  }

  // How many canaries ever started.
  get started(): number {
    return this.events.filter((each) => each instanceof CanaryStarted).length;
  }

  private readonly unheard: ((session: Session) => Promise<void>)[] = [];

  private get events() {
    return this.database.committed.canaries.events;
  }

  private get canaries(): readonly Canary[] {
    return this.database.committed.canaries.stored;
  }

  // An event is heard at once, or after the transaction that stands still.
  private async heard(
    hears: (session: Session) => Promise<void>,
  ): Promise<void> {
    this.unheard.push(hears);
    if (!this.database.writer) {
      await this.delivers();
    }
  }

  private closesOnHost(pullRequest: string): Date {
    this.minutes += 1;

    const at = this.clock.now();

    this.onHost(pullRequest, (opened) =>
      opened.recordHostClose({ merged: false, at }),
    );

    return at;
  }

  private onHost(
    id: string,
    changes: (pullRequest: ConfigPullRequest) => ConfigPullRequest,
  ): void {
    const stored = this.pullRequests.stored.get(id);

    if (stored) {
      this.pullRequests.stored.set(id, changes(stored));
    }
  }

  private lineChanged(): Promise<void> {
    return this.heard((session) =>
      this.readsWithin(session).lineChanged(STATION.lineId),
    );
  }

  private canariesWithin(session: Session): CanaryRepository {
    const { step, transaction } = session;
    const read = async <T>(
      work: (canaries: InMemoryCanaries) => Promise<T>,
    ): Promise<T> => {
      await step();

      return work(session.kept.canaries);
    };

    return {
      find: (id) => read((canaries) => canaries.find(id)),
      running: () => read((canaries) => canaries.running()),
      runningAt: (id) => read((canaries) => canaries.runningAt(id)),
      ofPullRequest: (id) => read((canaries) => canaries.ofPullRequest(id)),
      ofLineStartedSince: (line, since) =>
        read((canaries) => canaries.ofLineStartedSince(line, since)),
      ofTeam: (team) => read((canaries) => canaries.ofTeam(team)),
      add: (added) =>
        transaction.inTransaction(() =>
          read((canaries) => canaries.add(added)),
        ),
      save: (saved) =>
        transaction.inTransaction(() =>
          read((canaries) => canaries.save(saved)),
        ),
    };
  }

  private stationsWithin(session: Session): LinesCanaryStations {
    const { step, transaction } = session;
    const variants: StationVariantRepository = {
      atStation: async (id) => {
        await step();

        return session.kept.variants.get(id.value) ?? null;
      },
      add: (variant) =>
        transaction.inTransaction(async () => {
          await step();

          const at = variant.stationId.value;
          const { variants: rows } = session.kept;

          if (rows.get(at)?.runsAt(variant.openedAt) === true) {
            return false;
          }
          rows.set(at, variant);

          return true;
        }),
      remove: (variant) =>
        transaction.inTransaction(async () => {
          await step();
          if (
            session.kept.variants.get(variant.stationId.value)?.id ===
            variant.id
          ) {
            session.kept.variants.delete(variant.stationId.value);
          }
        }),
    };
    const lines = partial<LinesPort>({
      find: async () => {
        await step();

        return this.line;
      },
      preview: async () => ({
        ok: true,
        line: this.line,
        definition: partial<StationPreview & { ok: true }>({}).definition,
      }),
    });

    return new LinesCanaryStations(
      lines,
      new StationVariants(variants, lines, this.clock, canaryTermsFor()),
    );
  }

  private get line(): LineView {
    return partial<LineView>({
      id: STATION.lineId.value,
      workspaceId: STATION.workspaceId.value,
      stations: Object.values(PLACES).map(({ stationId }) =>
        partial<StationView>({ id: stationId.value, key: 'build' }),
      ),
      maintenance: partial<LineView['maintenance']>({
        canary: partial<LineView['maintenance']['canary']>({
          enabled: this.canaryOn,
          share: 0.5,
          windowMilliseconds: 14 * DAY,
          margin: 0.05,
          harmMargin: 0.2,
          onPass: 'suggest',
        }),
      }),
    });
  }

  private configsWithin({ step }: Session): StartsWith[4] {
    return partial<StartsWith[4]>({
      live: async (_line, stationId) => {
        await step();

        return partial<LiveConfig>({
          fingerprint:
            this.live[stationId.equals(PLACES.A.stationId) ? 'A' : 'B'],
          search: policyWith(this.room),
        });
      },
    });
  }

  private pullRequestsWithin({ step }: Session): StartsWith[1] {
    return partial<StartsWith[1]>({
      find: async (id) => {
        await step();

        return this.pullRequests.find(id);
      },
    });
  }

  private startsWithin(session: Session): StartCanary {
    const { step, transaction } = session;
    const canaries = this.canariesWithin(session);

    return new StartCanary(
      canaries,
      this.pullRequestsWithin(session),
      partial<StartsWith[2]>({
        find: async () =>
          partial<Candidate>({
            fingerprint: PROPOSED,
            block: StationBlock.of(BLOCK),
          }),
      }),
      { find: async () => null },
      this.configsWithin(session),
      partial<StartsWith[5]>({
        stationSettings: async () =>
          partial<StationSettings>({ search: policyWith(this.room) }),
      }),
      this.stationsWithin(session),
      partial<StartsWith[7]>({
        of: async () => {
          await step();

          return {
            runsPerDay: 100,
            runs: 700,
            sentBackOrHeld: { count: 70, of: 700 },
            checkFailed: { count: 35, of: 700 },
            pattern: { count: 210, of: 700 },
          };
        },
      }),
      new SearchMonths(
        this.spending.searchRepository,
        this.spending.judgeSpendRepository,
        canaries,
        { of: async (_line, _from, _to, currency) => Money.none(currency) },
        this.spending.proposalRepository,
        this.spending.proposalSpendRepository,
        this.spending.replaySpendRepository,
        this.spending.budgetRepository,
        { secondJudgingsOut: async () => [] },
      ),
      {
        generate: () => {
          this.made += 1;

          return `canary_${this.made}`;
        },
      },
      this.clock,
      QUIET,
      judgesReading(),
      transaction,
    );
  }

  private readsWithin(session: Session): ReadCanaries {
    return new ReadCanaries(
      this.canariesWithin(session),
      this.pullRequestsWithin(session),
      this.stationsWithin(session),
      this.configsWithin(session),
      partial<ReadsWith[4]>({ of: async () => [] }),
      { of: async () => new Map() },
      partial<ReadsWith[6]>({ find: async () => null }),
      partial<ReadsWith[7]>({ read: async () => null }),
      this.clock,
      QUIET,
    );
  }

  private concludesWithin(session: Session): ConcludeCanaries {
    return new ConcludeCanaries(
      this.canariesWithin(session),
      this.pullRequestsWithin(session),
      this.stationsWithin(session),
      partial<ConcludesWith[3]>({}),
      { notify: async () => undefined },
      this.startsWithin(session),
      {
        liveComparison: async () => ({
          fingerprint: this.live.A,
          status: { kind: 'pending' },
        }),
        check: async () => false,
      },
      session.transaction,
      this.clock,
      QUIET,
    );
  }
}

type StartsWith = ConstructorParameters<typeof StartCanary>;
type ReadsWith = ConstructorParameters<typeof ReadCanaries>;
type ConcludesWith = ConstructorParameters<typeof ConcludeCanaries>;
