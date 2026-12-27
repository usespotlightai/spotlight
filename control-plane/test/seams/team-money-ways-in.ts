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
import type {
  LinesPort as FilingLinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import type { UsageMemoriesPort } from '@maintenance/application/ports/usage-memories.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { ReadPatternHandler } from '@maintenance/application/queries/handlers/read-pattern.handler';
import { ReadPatternQuery } from '@maintenance/application/queries/read-pattern.query';
import { noLessons } from '@maintenance/application/services/brief-lessons.fake-spec';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { noLinking } from '@maintenance/application/services/pattern-linking.fake-spec';
import { PatternViews } from '@maintenance/application/services/pattern-views.service';
import { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aSurfacedPattern,
  memberOf,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { checksAfterHandOverFindings } from '@maintenance/domain/services/usage-detectors/checks-after-hand-over';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
// A person of a workspace, their place on one of its teams, and every way they have of spending that team's money: over the real access rules of
// identity, with the searches of the station in memory.
import { People as FilingPeople } from '@maintenance/infrastructure/acl/people.adapter';
import { Routes } from '@maintenance/infrastructure/acl/routes.adapter';
import type { ProposedMemoriesPort } from '@memory/application/ports/proposed-memories.port';
import type { RetirementProposalsPort } from '@memory/application/ports/retirement-proposals.port';
import { StopSearchHandler } from '@replays/application/commands/handlers/stop-search.handler';
import { StopSearchCommand } from '@replays/application/commands/stop-search.command';
import type { ConfigRevertsPort } from '@replays/application/ports/config-reverts.port';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type { PatternAimsPort } from '@replays/application/ports/pattern-aims.port';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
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
  QUIET,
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
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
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
  'tests a fix for a pattern in a chat',
  'files a pattern as a task',
  'files a pattern as a search',
  'files a pattern from the runs',
  'reads whether they may file one',
  'reads whether they may file one from the runs',
  'stops a search',
  'has Spotlight file one by itself',
] as const;

export type Way = (typeof WAYS)[number];

type Answer = 'goes' | 'told who can' | 'not found';

export interface Outcome {
  readonly answer: Answer;
  // The searches, the changes asked of them and the patterns filed that the request added.
  readonly spent: number;
  // In whose name.
  readonly by: readonly string[];
}

export const PAT = 'user_pat';

export const SPOTLIGHT = 'Spotlight';

// An owner who is on the team throughout and starts the search that others join or stop.
const ANN = 'user_ann';

const TELLS_WHO = /^"?Only members of the team and workspace admins can /;

const CHANGE = '{"prompt":"Test first."}';

// The pattern a person tests their own fix for in a chat.
const AIM = {
  code: '{"mode":"failing-tool-call","failure":"f"}',
  shows: 'The run calls cat on a path that is not there',
  gate: 'yes' as const,
  tasks: ['task_0', 'task_1', 'task_2', 'task_3'],
  runs: [],
};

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

// The services stay the same from one request to the next, so what they remember would show; what they stored is emptied.
class Station {
  private readonly memory = new InMemoryReplays();
  private readonly suppliers = new FakeSuppliers();
  private readonly tests: StationChangeTests;
  readonly requests: StationSearchRequests;
  readonly tool: TestStationChangeExtension;
  readonly stopping: StopSearchHandler;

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

    const validate = this.suppliers.configs.validate.bind(
      this.suppliers.configs,
    );

    // A request that changes nothing asks the search agent for a fix: its config validates as the live one.
    this.suppliers.configs.validate = async (...args) => {
      const validated = await validate(...args);

      return validated?.ok === true && !JSON.stringify(args).includes('prompt')
        ? { ...validated, hashes: validated.liveHashes }
        : validated;
    };

    this.tests = this.changeTests();
    this.requests = new StationSearchRequests(
      this.tests,
      this.memory.searchRepository,
      new InMemoryConfigPullRequests(),
      partial<CanaryRepository>({}),
      this.memory.candidateRepository,
      CLOCK,
      TRANSACTION,
    );
    this.tool = new TestStationChangeExtension(
      new TestStationChange(
        this.tests,
        this.suppliers.lines,
        partial<PatternAimsPort>({
          ofPattern: async ({ teamId, patternId }) =>
            teamId === STATION.teamId.value && patternId === 'pattern_aim'
              ? { kind: 'found', pattern: AIM }
              : { kind: 'unknown' },
        }),
      ),
    );
    this.stopping = new StopSearchHandler(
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

  async emptied(): Promise<void> {
    const { memory } = this;

    for (const each of [
      memory.sets,
      memory.candidates,
      memory.replays,
      memory.searches,
      memory.schedules,
      memory.budgets,
      memory.calibrations,
      memory.judgeSpends,
    ]) {
      each.clear();
    }

    const set = aSet(10);

    await memory.setRepository.add(
      withAcceptedChanges(this.suppliers.insights, set),
    );
    await memory.scheduleRepository.add(
      StationSearchSchedule.create({
        station: STATION,
        setId: set.id,
        at: NOW,
      }),
    );
  }

  // The searches, and the changes and fixes asked of them, with who asked; nobody for the search itself.
  get started(): ReadonlyMap<string, string | null> {
    return new Map(
      [...this.memory.searches.values()].flatMap((each) => [
        [each.id.value, null] as const,
        ...each.requests.map(
          (asked) =>
            [
              `${each.id.value} ${asked.candidateId.value}`,
              asked.requestedBy.value,
            ] as const,
        ),
        ...each.asks.map(
          (asked) =>
            [
              `${each.id.value} ${asked.id.value}`,
              asked.requestedBy?.value ?? SPOTLIGHT,
            ] as const,
        ),
      ]),
    );
  }

  get running(): string | null {
    const running = [...this.memory.searches.values()].find(
      (each) => each.isActive,
    );

    return running?.id.value ?? null;
  }

  private changeTests(): StationChangeTests {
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
        usageFor(memory),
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
        new CancelReplayRuns(suppliers.dispatch),
        CLOCK,
        TRANSACTION,
      ),
      usageFor(memory),
      { of: async () => [] },
      QUIET,
    );
  }
}

const calling = async (
  station: Station,
  person: string,
  mode: 'test' | 'search',
  name: string,
  pattern: string | null = null,
): Promise<Answer> => {
  const answer = await station.tool.call(
    {
      workspaceId: STATION.workspaceId.value,
      chatId: `chat_of_${person}`,
      teamId: STATION.teamId.value,
      requester: person,
      agentId: null,
      runId: null,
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
    {
      mode,
      name,
      hypothesis: 'Fewer missed tests.',
      config: CHANGE,
      pattern,
    },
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

// ---- The patterns ----

const BUILD = {
  id: STATION.stationId,
  name: 'Build',
  prompt: null,
  delivers: 'itself' as const,
  deliveryNote: null,
};

const LINE: MaintainedLine = {
  id: STATION.lineId,
  workspaceId: STATION.workspaceId,
  teamId: STATION.teamId,
  name: 'Delivery',
  repositories: ['acme/api'],
  enabled: true,
  files: true,
  searches: true,
  maxOpen: 1,
  searchMaxOpen: 1,
  needsStation: false,
  stationWarning: null,
  stationDelivers: null,
  station: BUILD,
  stations: [BUILD],
  source: null,
};

const AS_TASK = aSurfacedPattern('pattern_task', NOW);

const AS_SEARCH = Pattern.ofCorrection({
  id: PatternId.of('9f1c2a3b-4d5e-6f70-8192-a3b4c5d6e7f8'),
  workspaceId: STATION.workspaceId,
  teamId: STATION.teamId,
  lineId: STATION.lineId,
  key: 'polish',
  summary: 'Agents polish out of order',
  type: 'station',
  member: memberOf('polish_1', 'task_1', NOW),
  surfaces: true,
})
  .joined(memberOf('polish_2', 'task_1', NOW), true)
  .joined(memberOf('polish_3', 'task_2', NOW), true);

const fromRuns = (): Pattern => {
  const detected = checksAfterHandOverFindings({
    station: BUILD,
    read: {
      kind: 'read',
      failures: ['task_a', 'task_b', 'task_c'].map((task, index) => ({
        runId: RunId.of(`run_${index}`),
        taskId: TaskId.of(task),
        beganAt: new Date(NOW.getTime() - (3 - index) * 60_000),
        repository: 'acme/api',
        command: 'npm test',
        output: `FAIL on ${task}`,
      })),
    },
    names: new Map(),
    now: NOW,
  });

  if (detected.kind === 'unmeasured') {
    throw new Error('The checks were not measured');
  }

  return Pattern.ofFinding({
    id: PatternId.of('pattern_runs'),
    workspaceId: STATION.workspaceId,
    teamId: STATION.teamId,
    lineId: STATION.lineId,
    finding: detected.findings[0],
    now: NOW,
    surfaces: true,
  });
};

export const FROM_RUNS = fromRuns();

// The patterns of the line and their filing, down to the searches of the station; the tasks it files are listed.
class Patterns {
  private readonly stored = new Map<string, Pattern>();
  readonly filed: string[] = [];
  private readonly filing: PatternFiling;
  private readonly handler: FilePatternHandler;
  private readonly reader: ReadPatternHandler;

  constructor(may: MaintenanceAccess, searches: StationSearchRequests) {
    const patterns = partial<PatternRepository>({
      find: async (id) => this.stored.get(id.value) ?? null,
      ofLine: async () => [...this.stored.values()],
      ofLineLocked: async () => [...this.stored.values()],
      ofWorkspace: async () => [...this.stored.values()],
      save: async (each) => {
        this.stored.set(each.id.value, each);
      },
    });
    const corrections = partial<CorrectionRepository>({ find: async () => [] });
    const lines = partial<FilingLinesPort>({
      line: async (id) => (id.equals(LINE.id) ? LINE : null),
    });
    const work = partial<WorkPort>({
      taskNames: async () => new Map(),
      mergedPullRequests: async () => [],
      file: async (task) => {
        this.filed.push(task.filedBy?.value ?? SPOTLIGHT);

        return TaskId.of('task_fix');
      },
    });
    const seen = new TeamPatterns(may, patterns);

    this.filing = new PatternFiling(
      patterns,
      corrections,
      lines,
      work,
      new Routes(
        searches,
        partial<ProposedMemoriesPort>({}),
        partial<RetirementProposalsPort>({}),
        partial<ConfigRevertsPort>({}),
      ),
      noLessons,
      noLinking,
      CLOCK,
      TRANSACTION,
    );
    this.handler = new FilePatternHandler(seen, this.filing);
    this.reader = new ReadPatternHandler(
      seen,
      new PatternViews(
        corrections,
        partial<CorrectionsWithoutRunPort>({ countOnLine: async () => 0 }),
        patterns,
        lines,
        partial<RunCountsPort>({ atStation: async () => [0, 0] }),
        work,
        partial<UsageMemoriesPort>({}),
        { ofLines: async () => new Map() },
        CLOCK,
      ),
      may,
    );
  }

  only(pattern: Pattern): void {
    this.stored.clear();
    this.stored.set(pattern.id.value, pattern);
    this.filed.length = 0;
  }

  async file(pattern: Pattern): Promise<Answer> {
    this.only(pattern);
    await this.handler.execute(
      new FilePatternCommand(STATION.teamId.value, pattern.id.value, PAT),
    );

    return 'goes';
  }

  async read(pattern: Pattern): Promise<Answer> {
    this.only(pattern);

    const { filingBlock } = await this.reader.execute(
      new ReadPatternQuery(STATION.teamId.value, pattern.id.value, PAT),
    );

    if (filingBlock !== null && filingBlock !== 'may-not-file') {
      throw new Error(`The page says something else: ${filingBlock}`);
    }

    return filingBlock === null ? 'goes' : 'told who can';
  }

  async fillSlots(pattern: Pattern): Promise<Answer> {
    this.only(pattern);
    await this.filing.fillSlots(LINE.id);

    return 'goes';
  }
}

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

const stopped = async (station: Station): Promise<Answer> => {
  const { outcome } = await station.stopping.execute(
    new StopSearchCommand(
      STATION.teamId.value,
      station.running ?? 'none',
      actorFor(PAT),
    ),
  );

  if (outcome !== 'updated' || station.running !== null) {
    throw new Error(`The search was not stopped: ${outcome}`);
  }

  return 'goes';
};

const asked = (
  way: Way,
  station: Station,
  patterns: Patterns,
): Promise<Answer> => {
  switch (way) {
    case 'tests a change in a chat':
      return calling(station, PAT, 'test', 'of-pat');
    case 'tests a fix for a pattern in a chat':
      return calling(station, PAT, 'test', 'of-pat', 'pattern_aim');
    case 'starts a search in a chat':
    case 'joins a running search in a chat':
      return calling(station, PAT, 'search', 'of-pat');
    case 'files a pattern as a task':
      return patterns.file(AS_TASK);
    case 'files a pattern as a search':
      return patterns.file(AS_SEARCH);
    case 'files a pattern from the runs':
      return patterns.file(FROM_RUNS);
    case 'reads whether they may file one':
      return patterns.read(AS_TASK);
    case 'reads whether they may file one from the runs':
      return patterns.read(FROM_RUNS);
    case 'has Spotlight file one by itself':
      return patterns.fillSlots(AS_SEARCH);
    case 'stops a search':
      return stopped(station);
  }
};

// The workspace over time. The access rules are the same ones throughout, so what they remember of a person would show.
export class TeamMoney {
  private readonly workspace: WorkspaceInMemory;
  private readonly station: Station;
  private readonly patterns: Patterns;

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

    this.station = new Station(
      new SearchPeople(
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
      ),
    );
    this.patterns = new Patterns(
      new MaintenanceAccess(new FilingPeople(access)),
      this.station.requests,
    );
  }

  moved(place: Place): void {
    this.workspace.workspace = workspaceWith(place);
    this.workspace.team = teamWith(place);
  }

  // What becomes of one request, at a station with nothing else asked of it but the search that is joined or stopped.
  async asked(way: Way): Promise<Outcome> {
    const { station, patterns } = this;

    await station.emptied();
    patterns.filed.length = 0;

    if (
      way === 'joins a running search in a chat' ||
      way === 'stops a search'
    ) {
      await calling(station, ANN, 'search', 'of-ann');
    }

    const before = station.started;
    let answer: Answer;

    try {
      answer = await asked(way, station, patterns);
    } catch (error) {
      answer = refusalOf(error);
    }

    const added = [...station.started].filter(([id]) => !before.has(id));

    return {
      answer,
      spent: added.length + patterns.filed.length,
      by: [...added.flatMap(([, person]) => person ?? []), ...patterns.filed],
    };
  }
}
