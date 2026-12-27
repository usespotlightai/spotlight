// A person of a workspace with two teams, and every way of changing what one of them learned from its runs: its patterns, its corrections and its
// usage sweeps, over the real access rules of identity. The person is always a member of the other team while they are in the workspace.
import type { WorkspaceRolesPort } from '@identity/application/ports/workspace-roles.port';
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { Team } from '@identity/domain/aggregates/team.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import type { TeamRepository } from '@identity/domain/repositories/team.repository';
import type { WorkspaceRepository } from '@identity/domain/repositories/workspace.repository';
import { TeamKey } from '@identity/domain/value-objects/team-key.vo';
import { TeamName } from '@identity/domain/value-objects/team-name.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { DismissPatternCommand } from '@maintenance/application/commands/dismiss-pattern.command';
import { DismissPatternHandler } from '@maintenance/application/commands/handlers/dismiss-pattern.handler';
import { RetractCorrectionHandler } from '@maintenance/application/commands/handlers/retract-correction.handler';
import { SweepLineUsageHandler } from '@maintenance/application/commands/handlers/sweep-line-usage.handler';
import { UnlinkPatternHandler } from '@maintenance/application/commands/handlers/unlink-pattern.handler';
import { RetractCorrectionCommand } from '@maintenance/application/commands/retract-correction.command';
import { SweepLineUsageCommand } from '@maintenance/application/commands/sweep-line-usage.command';
import { UnlinkPatternCommand } from '@maintenance/application/commands/unlink-pattern.command';
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { ReviewDismissalsPort } from '@maintenance/application/ports/review-dismissals.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import type { RunSuccessPort } from '@maintenance/application/ports/run-success.port';
import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import type { StationCalibrationsPort } from '@maintenance/application/ports/station-calibrations.port';
import type { StoredLinesPort } from '@maintenance/application/ports/stored-lines.port';
import type { UsageMemoriesPort } from '@maintenance/application/ports/usage-memories.port';
import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { ListTaskCorrectionsHandler } from '@maintenance/application/queries/handlers/list-task-corrections.handler';
import { ReadPatternHandler } from '@maintenance/application/queries/handlers/read-pattern.handler';
import { ReadTaskMaintenanceHandler } from '@maintenance/application/queries/handlers/read-task-maintenance.handler';
import { ListTaskCorrectionsQuery } from '@maintenance/application/queries/list-task-corrections.query';
import { ReadPatternQuery } from '@maintenance/application/queries/read-pattern.query';
import { ReadTaskMaintenanceQuery } from '@maintenance/application/queries/read-task-maintenance.query';
import { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import type { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import { PatternViews } from '@maintenance/application/services/pattern-views.service';
import { TeamCorrections } from '@maintenance/application/services/team-corrections.service';
import { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  aSurfacedPattern,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import { UsageDetectionSchedule } from '@maintenance/domain/aggregates/usage-detection-schedule.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { UsageDetectionScheduleRepository } from '@maintenance/domain/repositories/usage-detection-schedule.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { People } from '@maintenance/infrastructure/acl/people.adapter';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

import { FROM_RUNS, type Place } from './team-money-ways-in';

// ---- The ways ----

export const CHANGES = [
  'dismisses a pattern that waits',
  'dismisses a pattern with a task',
  'unlinks a pattern',
  'retracts a correction',
  'restores a correction',
  'asks for a sweep',
] as const;

export const READS = [
  'reads whether they may change a pattern',
  'reads whether they may change a pattern from the runs',
  'reads whether they may change the pattern of a task',
  'reads whether they may retract a correction',
] as const;

export const BY_ITSELF = [
  'has the operator sweep the line',
  'has a review dismissed on GitHub',
] as const;

export const WAYS = [...CHANGES, ...READS, ...BY_ITSELF] as const;

export type Way = (typeof WAYS)[number];

// The team in the address of the request: the one the pattern belongs to, or the other one.
export type Through = 'its team' | 'the other team';

export interface Outcome {
  // A read tells whether they may; a change goes, or says who can.
  readonly answer: 'goes' | 'told who can' | 'not found';
  // What is different afterwards, and in whose name.
  readonly changed: readonly string[];
}

export const PAT = 'user_pat';

// An owner on both teams throughout: the pattern was filed and the correction made in their name.
export const ANN = 'user_ann';

const NOW = new Date('2026-12-26T09:00:00.000Z');
const LATER = new Date(NOW.getTime() + 60 * 60 * 1000);

const WAITING = aSurfacedPattern('waiting', NOW);
const FILED = aFiledPattern('filed', NOW);
const LINKED = aSurfacedPattern('linked', NOW).linkedTo(
  WAITING,
  'The same tasks',
  NOW,
);

const { workspaceId: WORKSPACE, teamId: TEAM, lineId: LINE } = WAITING;
const OTHER_TEAM = TeamId.of('team_other');
const TASK = TaskId.of('fix_filed');

const MADE = Correction.noted({
  id: CorrectionId.of('corr_1'),
  workspaceId: WORKSPACE,
  teamId: TEAM,
  lineId: LINE,
  stationId: StationId.of('station_build'),
  taskId: TASK,
  runId: RunId.of('run_1'),
  source: 'sent-back',
  key: 'action:1',
  text: 'Wrong file.',
  place: null,
  pair: null,
  reviewedHead: null,
  notePosition: null,
  author: UserId.of(ANN),
  at: NOW,
});

const RETRACTED = MADE.retractedBy(UserId.of(ANN), NOW);

const CLOCK = { now: () => NOW, sleep: async () => {} };
const TRANSACTION = { inTransaction: <T>(work: () => Promise<T>) => work() };
const LOGGER = partial<LoggerPort>({ info: () => {}, warn: () => {} });

const workspaceWith = (place: Place): Workspace =>
  Workspace.rehydrate({
    id: WORKSPACE,
    name: WorkspaceName.of('Acme'),
    slug: WorkspaceSlug.of('acme'),
    members: [
      { userId: UserId.of(ANN), role: WorkspaceRole.owner, suspendedAt: null },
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

const teamOf = (id: TeamId, key: string, withPat: boolean): Team =>
  Team.rehydrate({
    id,
    workspaceId: WORKSPACE,
    key: TeamKey.of(key),
    name: TeamName.of(key),
    origin: 'configuration',
    members: [UserId.of(ANN), ...(withPat ? [UserId.of(PAT)] : [])],
    version: 0,
  });

const refusalOf = (error: unknown): Outcome['answer'] => {
  const kind =
    error instanceof Error && 'kind' in error ? error.kind : undefined;

  if (kind === 'not-found') {
    return 'not found';
  }

  if (
    kind === 'not-allowed' &&
    error instanceof Error &&
    error.message.startsWith(
      'Only members of the team and workspace admins can ',
    )
  ) {
    return 'told who can';
  }

  throw error;
};

const told = (may: boolean): Outcome['answer'] =>
  may ? 'goes' : 'told who can';

// ---- The team and what it learned ----

// The services are the same ones for every request, so what they remember of a person would show; what is stored is put back before each.
export class TeamLearning {
  private readonly patterns = new Map<string, Pattern>();
  private correction = MADE;
  private schedule = UsageDetectionSchedule.first(LINE, LATER);
  private readonly notes: string[] = [];

  private readonly dismissing: DismissPatternHandler;
  private readonly unlinking: UnlinkPatternHandler;
  private readonly retracting: RetractCorrectionHandler;
  private readonly retractions: CorrectionRetractions;
  private readonly sweeping: SweepLineUsageHandler;
  private readonly reading: ReadPatternHandler;
  private readonly readingTask: ReadTaskMaintenanceHandler;
  private readonly listing: ListTaskCorrectionsHandler;

  constructor(private place: Place) {
    const access = new MaintenanceAccess(
      new People(
        new WorkspaceAccess(
          partial<WorkspaceRolesPort>({}),
          partial<WorkspaceRepository>({
            find: async (id) =>
              id.equals(WORKSPACE) ? workspaceWith(this.place) : null,
          }),
          partial<TeamRepository>({
            find: async (id) => {
              if (id.equals(TEAM)) {
                return teamOf(TEAM, 'core', this.place?.onTeam === true);
              }

              return id.equals(OTHER_TEAM)
                ? teamOf(OTHER_TEAM, 'side', this.place !== null)
                : null;
            },
          }),
        ),
      ),
    );
    const patterns = partial<PatternRepository>({
      find: async (id) => this.patterns.get(id.value) ?? null,
      fixedIn: async (id) =>
        [...this.patterns.values()].find(
          (each) => each.fixedIn?.equals(id) === true,
        ) ?? null,
      ofLine: async () => [...this.patterns.values()],
      ofLineLocked: async () => [...this.patterns.values()],
      ofWorkspace: async () => [...this.patterns.values()],
      save: async (each) => {
        this.patterns.set(each.id.value, each);
      },
    });
    const corrections = partial<CorrectionRepository>({
      find: async () => [this.correction],
      ofTask: async () => [this.correction],
      withKeyIn: async () => [this.correction],
      causeUnknownOf: async () => new Set(),
      causeKnown: async () => {},
      causeRead: async () => {},
      readCauseLater: async () => {},
      save: async (each) => {
        this.correction = each;
      },
    });
    const lines = partial<LinesPort>({
      line: async (id) =>
        id.equals(LINE)
          ? partial<MaintainedLine>({
              id,
              workspaceId: WORKSPACE,
              teamId: TEAM,
              station: null,
              stations: [],
              maxOpen: 1,
            })
          : null,
    });
    const task = partial<CorrectedTask>({
      id: TASK,
      workspaceId: WORKSPACE,
      teamId: TEAM,
      lineId: LINE,
      finishedAt: null,
      pullRequests: [],
    });
    const work = partial<WorkPort>({
      task: async () => task,
      note: async (taskId) => {
        this.notes.push(`${taskId.value} is told`);
      },
      taskNames: async () => new Map(),
      mergedPullRequests: async () => [],
    });
    const seen = new TeamPatterns(access, patterns);
    const views = new PatternViews(
      corrections,
      partial<CorrectionsWithoutRunPort>({ countOnLine: async () => 0 }),
      patterns,
      lines,
      partial<RunCountsPort>({ atStation: async () => [0, 0] }),
      work,
      partial<UsageMemoriesPort>({}),
      { ofLines: async () => new Map() },
      CLOCK,
    );

    this.dismissing = new DismissPatternHandler(
      seen,
      patterns,
      work,
      CLOCK,
      TRANSACTION,
    );
    this.unlinking = new UnlinkPatternHandler(
      seen,
      new PatternLinking(
        patterns,
        lines,
        { twinsFolded: async () => {} },
        CLOCK,
        TRANSACTION,
        LOGGER,
      ),
    );
    this.retractions = new CorrectionRetractions(
      corrections,
      partial<TaskGroupingRepository>({ ofTaskLocked: async () => null }),
      partial<ReviewDismissalsPort>({}),
      partial<RunSuccessPort>({}),
      partial<StationCalibrationsPort>({}),
      work,
      TRANSACTION,
      CLOCK,
      LOGGER,
    );
    this.retracting = new RetractCorrectionHandler(
      new TeamCorrections(access, corrections),
      this.retractions,
      corrections,
    );
    this.sweeping = new SweepLineUsageHandler(
      access,
      lines,
      new UsageDetectionSchedules(
        partial<UsageDetectionScheduleRepository>({
          ofLine: async () => this.schedule,
          save: async (each) => {
            this.schedule = each;
          },
        }),
        partial<DetectUsagePatterns>({}),
        lines,
        partial<StoredLinesPort>({}),
        partial<RunTrailsPort>({}),
        work,
        CLOCK,
        TRANSACTION,
        LOGGER,
        partial<ErrorReportsPort>({}),
        partial<TelemetryPort>({}),
      ),
    );
    this.reading = new ReadPatternHandler(seen, views, access);
    this.readingTask = new ReadTaskMaintenanceHandler(
      access,
      work,
      patterns,
      views,
    );
    this.listing = new ListTaskCorrectionsHandler(access, work, corrections);
  }

  moved(place: Place): void {
    this.place = place;
  }

  async asked(way: Way, through: Through): Promise<Outcome> {
    this.patterns.clear();

    for (const each of way === 'unlinks a pattern'
      ? [WAITING, LINKED]
      : [WAITING, FILED, FROM_RUNS]) {
      this.patterns.set(each.id.value, each);
    }

    this.correction = way === 'restores a correction' ? RETRACTED : MADE;
    this.schedule = UsageDetectionSchedule.first(LINE, LATER);
    this.notes.length = 0;

    const before = this.stored;
    let answer: Outcome['answer'];

    try {
      answer = await this.answered(
        way,
        (through === 'its team' ? TEAM : OTHER_TEAM).value,
      );
    } catch (error) {
      answer = refusalOf(error);
    }

    return {
      answer,
      changed: [
        ...this.stored.filter((each) => !before.includes(each)),
        ...this.notes,
      ],
    };
  }

  private get stored(): readonly string[] {
    const { retraction, retracted } = this.correction;

    return [
      ...[...this.patterns.values()].map(
        (each) =>
          `${each.id.value} is ${each.state}${each.dismissal ? ` by ${each.dismissal.by?.value ?? 'nobody'}` : ''}${each.link ? `, linked to ${each.link.to.value}` : ''}`,
      ),
      `the correction is ${retracted ? 'retracted' : 'counted'}${retraction ? `, last retracted by ${retraction.by?.value ?? 'nobody'}` : ''}`,
      `the sweep is due ${this.schedule.sweepDueAt.toISOString()}`,
    ];
  }

  private async answered(way: Way, team: string): Promise<Outcome['answer']> {
    const { value: line } = LINE;

    switch (way) {
      case 'dismisses a pattern that waits':
        await this.dismissing.execute(
          new DismissPatternCommand(team, WAITING.id.value, PAT, null),
        );
        break;
      case 'dismisses a pattern with a task':
        await this.dismissing.execute(
          new DismissPatternCommand(team, FILED.id.value, PAT, null),
        );
        break;
      case 'unlinks a pattern':
        await this.unlinking.execute(
          new UnlinkPatternCommand(team, LINKED.id.value, PAT),
        );
        break;
      case 'retracts a correction':
      case 'restores a correction':
        await this.retracting.execute(
          new RetractCorrectionCommand(
            team,
            MADE.id.value,
            PAT,
            way === 'retracts a correction',
          ),
        );
        break;
      case 'asks for a sweep':
        await this.sweeping.execute(
          new SweepLineUsageCommand(line, { teamId: team, viewerId: PAT }),
        );
        break;
      case 'has the operator sweep the line':
        await this.sweeping.execute(new SweepLineUsageCommand(line, null));
        break;
      case 'has a review dismissed on GitHub':
        await this.retractions.reviewDismissed(WORKSPACE, 1);
        break;
      case 'reads whether they may change a pattern':
      case 'reads whether they may change a pattern from the runs': {
        const { id } =
          way === 'reads whether they may change a pattern'
            ? WAITING
            : FROM_RUNS;
        const { mayChange } = await this.reading.execute(
          new ReadPatternQuery(team, id.value, PAT),
        );

        return told(mayChange);
      }
      case 'reads whether they may change the pattern of a task': {
        const fixes = await this.readingTask.execute(
          new ReadTaskMaintenanceQuery(team, TASK.value, PAT),
        );

        if (!fixes) {
          throw new Error('The task fixes a pattern');
        }

        return told(fixes.mayChange);
      }
      case 'reads whether they may retract a correction': {
        const listed = await this.listing.execute(
          new ListTaskCorrectionsQuery(team, TASK.value, PAT),
        );

        if (listed.length !== 1) {
          throw new Error('The task has one correction');
        }

        return told(listed.every((each) => each.mayChange));
      }
    }

    return 'goes';
  }
}
