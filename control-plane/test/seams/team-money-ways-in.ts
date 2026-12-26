import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceRolesPort } from '@identity/application/ports/workspace-roles.port';
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { Team } from '@identity/domain/aggregates/team.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { TeamKey } from '@identity/domain/value-objects/team-key.vo';
import { TeamName } from '@identity/domain/value-objects/team-name.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { FilePatternCommand } from '@maintenance/application/commands/file-pattern.command';
import { FilePatternHandler } from '@maintenance/application/commands/handlers/file-pattern.handler';
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type { LinesPort as FilingLinesPort } from '@maintenance/application/ports/lines.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import type { UsageMemoriesPort } from '@maintenance/application/ports/usage-memories.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { ReadPatternHandler } from '@maintenance/application/queries/handlers/read-pattern.handler';
import { ReadPatternQuery } from '@maintenance/application/queries/read-pattern.query';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { PatternViews } from '@maintenance/application/services/pattern-views.service';
import { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { aSurfacedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
// A person of a workspace, their place on one of its teams, and every way they have of spending that team's money: over the real access rules of
// identity, with the searches of the station in memory.
import { People as FilingPeople } from '@maintenance/infrastructure/acl/people.adapter';
import { StopSearchHandler } from '@replays/application/commands/handlers/stop-search.handler';
import { StopSearchCommand } from '@replays/application/commands/stop-search.command';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type { PatternAimsPort } from '@replays/application/ports/pattern-aims.port';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import { ReplaysAccess } from '@replays/application/services/replays-access.service';
import {
  calibrationsFor,
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  refreshingFor,
  snapshotsFor,
  stepsFor,
  TRANSACTION,
  usageFor,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { StartSearch } from '@replays/application/services/start-search.service';
import { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import { StationSearchRequests } from '@replays/application/services/station-search-requests.service';
import { TestStationChange } from '@replays/application/services/test-station-change.service';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import {
  aSet,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  NOW,
  STATION,
} from '@replays/domain/replays.fake-spec';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { TestStationChangeExtension } from '@replays/infrastructure/acl/chat-tool-extension.adapter';
import { People as SearchPeople } from '@replays/infrastructure/acl/people.adapter';
import { isJsonObject } from '@shared-kernel/domain/json-value';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

import { WorkspaceInMemory } from './workspace-in-memory';

// ---- Where a person stands ----

// Null for one who is not in the workspace at all.
export type Place = {
  readonly role: 'owner' | 'admin' | 'member';
  readonly onTeam: boolean;
  readonly suspended: boolean;
} | null;

export const PLACES: readonly Place[] = [
  null,
  ...(['owner', 'admin', 'member'] as const).flatMap((role) =>
    [true, false].flatMap((onTeam) =>
      [false, true].map((suspended) => ({ role, onTeam, suspended })),
    ),
  ),
];

export const placeText = (place: Place): string =>
  place
    ? `${place.suspended ? 'suspended ' : ''}${place.role} ${place.onTeam ? 'on' : 'off'} the team`
    : 'stranger';

// ---- The ways in ----

export const WAYS = [
  'tests a change in a chat',
  'starts a search in a chat',
  'joins a running search in a chat',
  'has a pattern searched',
  'files a pattern',
  'reads whether they may file',
  'stops a search',
  'has Spotlight search by itself',
] as const;

export type Way = (typeof WAYS)[number];

export type Answer = 'goes' | 'told who can' | 'not found';

export interface Outcome {
  readonly answer: Answer;
  // The searches, the changes asked of them and the patterns filed that the request added.
  readonly spent: number;
}

const PAT = 'user_pat';

// An owner who is on the team throughout and starts the search that others join or stop.
const ANN = 'user_ann';

const TELLS_WHO = /^"?Only members of the team and workspace admins can /;

const CHANGE = '{"prompt":"Test first."}';

const LIVE = { key: 'build', name: 'Build', kind: 'work' };

const POLICY = SearchPolicy.of({
  enabled: true,
  monthlyCeiling: 50,
  currency: 'USD',
  ceiling: 10,
  periodMilliseconds: 7 * 24 * 60 * 60 * 1000,
  onAlert: true,
  cooldownMilliseconds: 3 * 24 * 60 * 60 * 1000,
  agent: null,
  iterations: 2,
  repeats: null,
  objective: null,
  requestsPerDay: 3,
});

const workspaceWith = (place: Place): Workspace =>
  Workspace.rehydrate({
    id: STATION.workspaceId,
    name: WorkspaceName.of('Acme'),
    slug: WorkspaceSlug.of('acme'),
    members: [
      {
        userId: UserId.of(ANN),
        role: WorkspaceRole.owner,
        suspendedAt: null,
      },
      ...(place
        ? [
            {
              userId: UserId.of(PAT),
              role: WorkspaceRole.of(place.role),
              suspendedAt: place.suspended ? NOW : null,
            },
          ]
        : []),
    ],
    version: 0,
  });

const teamWith = (place: Place): Team =>
  Team.rehydrate({
    id: STATION.teamId,
    workspaceId: STATION.workspaceId,
    key: TeamKey.of('core'),
    name: TeamName.of('Core'),
    origin: 'configuration',
    members: [
      UserId.of(ANN),
      ...(place?.onTeam === true ? [UserId.of(PAT)] : []),
    ],
    version: 0,
  });

// ---- The station and its searches ----

class Station {
  private readonly memory = new InMemoryReplays();
  private readonly suppliers = new FakeSuppliers();

  constructor(private readonly people: SearchPeople) {
    this.memory.startsPlannedReplays = true;
    this.suppliers.configs.live = async () => ({
      lineKey: 'delivery',
      block: StationBlock.of(LIVE),
      fingerprint: LIVE_FINGERPRINT,
      agentFingerprint: LIVE_FINGERPRINT,
      scoring: CandidateScoring.of({
        checksChanges: true,
        judge: JudgeCriteria.of({ claims: [] }),
        rubricVersion: null,
      }),
      hashes: LIVE_HASHES,
      threshold: null,
      search: POLICY,
      agent: SearchAgent.of({
        harness: 'claude-code',
        model: null,
        effort: null,
      }),
    });
  }

  async withItsSet(): Promise<this> {
    const set = aSet(10);

    await this.memory.setRepository.add(
      withAcceptedChanges(this.suppliers.insights, set),
    );
    await this.memory.scheduleRepository.add(
      StationSearchSchedule.create({
        station: STATION,
        setId: set.id,
        at: NOW,
      }),
    );

    return this;
  }

  // The searches, and the changes and fixes asked of them.
  get started(): readonly string[] {
    return [...this.memory.searches.values()].flatMap((each) => [
      each.id.value,
      ...each.requests.map(
        (asked) => `${each.id.value} ${asked.candidateId.value}`,
      ),
      ...each.asks.map((asked) => `${each.id.value} ${asked.id.value}`),
    ]);
  }

  get running(): string | null {
    const running = [...this.memory.searches.values()].find(
      (each) => each.isActive,
    );

    return running?.id.value ?? null;
  }

  // A search that changes nothing asks its agent for a fix: its config validates as the live one.
  asksForAFix(): void {
    const { configs } = this.suppliers;
    const validate = configs.validate.bind(configs);

    configs.validate = async (...args) => {
      const validated = await validate(...args);

      return validated?.ok
        ? { ...validated, hashes: validated.liveHashes }
        : validated;
    };
  }

  requests(): StationSearchRequests {
    return new StationSearchRequests(
      this.tests(),
      this.memory.searchRepository,
      new InMemoryConfigPullRequests(),
      partial<CanaryRepository>({}),
      this.memory.candidateRepository,
      CLOCK,
      TRANSACTION,
    );
  }

  tool(): TestStationChangeExtension {
    return new TestStationChangeExtension(
      new TestStationChange(
        this.tests(),
        this.suppliers.lines,
        partial<PatternAimsPort>({}),
      ),
    );
  }

  stopping(): StopSearchHandler {
    return new StopSearchHandler(
      new ReplaysAccess(
        this.people,
        this.suppliers.lines,
        this.memory.setRepository,
        this.memory.replayRepository,
        this.memory.searchRepository,
      ),
      this.memory.searchRepository,
      CLOCK,
      TRANSACTION,
    );
  }

  private tests(): StationChangeTests {
    const { memory, suppliers } = this;
    const sha = { sha256: (text: string) => text };

    return new StationChangeTests(
      suppliers.lines,
      suppliers.configs,
      this.people,
      memory.scheduleRepository,
      memory.setRepository,
      memory.searchRepository,
      memory.candidateRepository,
      new InMemoryConfigPullRequests(),
      refreshingFor(memory, suppliers),
      new CheckSearchReadiness(
        memory.setRepository,
        memory.searchRepository,
        new SetHealths(
          suppliers.configs,
          memory.replayRepository,
          memory.candidateRepository,
        ),
        suppliers.dispatch,
        calibrationsFor(memory, suppliers),
        memory.months(),
        sha,
        IDS,
        CLOCK,
      ),
      new StartSearch(
        snapshotsFor(memory, suppliers),
        stepsFor(memory, suppliers, CLOCK),
        memory.setRepository,
        memory.searchRepository,
        memory.scheduleRepository,
        memory.budgetRepository,
        memory.months(),
        sha,
        IDS,
        CLOCK,
        TRANSACTION,
        judgesReading(),
      ),
      memory.months(),
      snapshotsFor(memory, suppliers),
      stepsFor(memory, suppliers, CLOCK),
      IDS,
      CLOCK,
      TRANSACTION,
      { of: async () => ({ kind: 'matches' }) },
      new CancelSearch(
        memory.searchRepository,
        memory.replayRepository,
        suppliers.dispatch,
        CLOCK,
        TRANSACTION,
      ),
      usageFor(memory),
      { of: async () => [] },
    );
  }
}

const calling = async (
  station: Station,
  person: string,
  mode: 'test' | 'search',
  name: string,
): Promise<Answer> => {
  const answer = await station.tool().call(
    {
      workspaceId: STATION.workspaceId.value,
      chatId: `chat_of_${person}`,
      teamId: STATION.teamId.value,
      startedBy: person,
      target: {
        teamId: STATION.teamId.value,
        lineId: STATION.lineId.value,
        lineKey: 'delivery',
        lineName: 'Delivery',
        stationId: STATION.stationId.value,
        stationKey: 'build',
        stationName: 'Build',
      },
    },
    { mode, name, hypothesis: 'Fewer missed tests.', config: CHANGE },
  );

  if (!isJsonObject(answer)) {
    throw new Error('The tool answers with an object');
  }

  return answerIn(answer.started === true, JSON.stringify(answer.reason));
};

const answerIn = (started: boolean, reason: string): Answer => {
  if (started) {
    return 'goes';
  }

  if (TELLS_WHO.test(reason)) {
    return 'told who can';
  }

  throw new Error(`Something else was said: ${reason}`);
};

const searching = async (
  station: Station,
  requester: string | null,
): Promise<Answer> => {
  station.asksForAFix();

  const outcome = await station.requests().request({
    workspaceId: STATION.workspaceId.value,
    teamId: STATION.teamId.value,
    lineId: STATION.lineId.value,
    stationId: STATION.stationId.value,
    requester,
    name: 'pattern-p1',
    hypothesis: 'Fewer missed tests.',
  });

  return outcome.outcome === 'refused'
    ? answerIn(false, outcome.reason)
    : answerIn(true, '');
};

// ---- The pattern ----

const PATTERN = aSurfacedPattern('pattern_1', NOW);

const filing = (may: MaintenanceAccess, filed: string[]) => {
  const patterns = new TeamPatterns(
    may,
    partial<PatternRepository>({
      find: async (id) => (id.equals(PATTERN.id) ? PATTERN : null),
    }),
  );

  return {
    file: () =>
      new FilePatternHandler(
        patterns,
        partial<PatternFiling>({
          file: async (id, by) => {
            filed.push(`${id.value} by ${by?.value ?? 'nobody'}`);

            return PATTERN;
          },
        }),
        may,
      ).execute(
        new FilePatternCommand(STATION.teamId.value, PATTERN.id.value, PAT),
      ),
    read: () =>
      new ReadPatternHandler(
        patterns,
        new PatternViews(
          partial<CorrectionRepository>({ find: async () => [] }),
          partial<CorrectionsWithoutRunPort>({ countOnLine: async () => 0 }),
          partial<PatternRepository>({ ofLine: async () => [PATTERN] }),
          partial<FilingLinesPort>({ line: async () => null }),
          partial<RunCountsPort>({ atStation: async () => [0, 0] }),
          partial<WorkPort>({
            taskNames: async () => new Map(),
            mergedPullRequests: async () => [],
          }),
          partial<UsageMemoriesPort>({}),
          { ofLines: async () => new Map() },
          CLOCK,
        ),
        may,
      ).execute(
        new ReadPatternQuery(STATION.teamId.value, PATTERN.id.value, PAT),
      ),
  };
};

const refusalOf = (error: unknown): Answer => {
  const kind =
    error instanceof Error && 'kind' in error ? error.kind : undefined;

  if (kind === 'not-found') {
    return 'not found';
  }

  if (
    kind === 'not-allowed' &&
    error instanceof Error &&
    TELLS_WHO.test(error.message)
  ) {
    return 'told who can';
  }

  throw error;
};

// ---- One request ----

const asked = async (
  way: Way,
  may: MaintenanceAccess,
  station: Station,
  filed: string[],
): Promise<Answer> => {
  switch (way) {
    case 'tests a change in a chat':
      return calling(station, PAT, 'test', 'of-pat');
    case 'starts a search in a chat':
    case 'joins a running search in a chat':
      return calling(station, PAT, 'search', 'of-pat');
    case 'has a pattern searched':
      return searching(station, PAT);
    case 'has Spotlight search by itself':
      return searching(station, null);
    case 'files a pattern':
      await filing(may, filed).file();

      return 'goes';
    case 'reads whether they may file': {
      const { filingBlock } = await filing(may, filed).read();

      return filingBlock === 'not-on-team' ? 'told who can' : 'goes';
    }
    case 'stops a search': {
      const search = station.running ?? 'none';
      const stopped = await station
        .stopping()
        .execute(
          new StopSearchCommand(STATION.teamId.value, search, actorFor(PAT)),
        );

      if (stopped.outcome !== 'updated' || station.running !== null) {
        throw new Error(`The search was not stopped: ${stopped.outcome}`);
      }

      return 'goes';
    }
  }
};

// The workspace over time. The access rules are the same ones throughout, so what they remember of a person would show.
export class TeamMoney {
  private readonly workspace: WorkspaceInMemory;
  private readonly searchers: SearchPeople;
  private readonly filers: MaintenanceAccess;

  constructor(place: Place) {
    this.workspace = new WorkspaceInMemory(
      workspaceWith(place),
      teamWith(place),
    );

    const access = new WorkspaceAccess(
      partial<WorkspaceRolesPort>({}),
      this.workspace.workspaces,
      this.workspace.teams,
    );

    this.searchers = new SearchPeople(
      access,
      partial<TeamDirectoryPort>({
        find: async (id) =>
          id.equals(STATION.teamId)
            ? {
                id,
                workspaceId: STATION.workspaceId,
                key: 'core',
                name: 'Core',
                members: [],
              }
            : null,
      }),
    );
    this.filers = new MaintenanceAccess(new FilingPeople(access));
  }

  moved(place: Place): void {
    this.workspace.workspace = workspaceWith(place);
    this.workspace.team = teamWith(place);
  }

  // What becomes of one request, at a station with nothing else asked of it but the search that is joined or stopped.
  async asked(way: Way): Promise<Outcome> {
    const station = await new Station(this.searchers).withItsSet();
    const filed: string[] = [];

    if (
      way === 'joins a running search in a chat' ||
      way === 'stops a search'
    ) {
      await calling(station, ANN, 'search', 'of-ann');
    }

    const before = new Set(station.started);
    let answer: Answer;

    try {
      answer = await asked(way, this.filers, station, filed);
    } catch (error) {
      answer = refusalOf(error);
    }

    const added = station.started.filter((each) => !before.has(each));

    return { answer, spent: added.length + filed.length };
  }
}
