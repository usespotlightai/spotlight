import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
// StationTrials over one run at a station, as a test sets it up: what the run left, and the line that its trial tries.
import type { RunFacts } from '@runs/application/ports/run-facts.port';
import type { RunJournalsPort } from '@runs/application/ports/run-journals.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ToolDeclaration } from '@work/application/contracts/tools.contract';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { RunEvidencePort } from '@work/application/ports/run-evidence.port';
import { cannedReadyProfiles } from '@work/application/ports/runs.fake-spec';
import type {
  TrialOrdering,
  TrialRequest,
} from '@work/application/ports/station-trials.port';
import type { CandidateLines } from '@work/application/services/candidate-lines.service';
import { RunCatalog } from '@work/application/services/run-catalog.service';
import { StationOrdering } from '@work/application/services/station-ordering';
import type { StationSkills } from '@work/application/services/station-skills.service';
import { StationTrials } from '@work/application/services/station-trials.service';
import { TeamIntegrations } from '@work/application/services/team-integrations.service';
import type { TouchedFiles } from '@work/application/services/touched-files';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import { DispatchVersionConflictError } from '@work/domain/exceptions/dispatch-version-conflict.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { DispatchEnding } from '@work/domain/value-objects/dispatch-ending.vo';
import { runOrderOf } from '@work/domain/value-objects/dispatch-order.fake-spec';
import { HarnessCatalogue } from '@work/domain/value-objects/harness-catalogue.vo';
import {
  lineMapOf,
  repositoryOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export const NOW = new Date(Date.UTC(2026, 9, 1, 9));
export const ORIGINAL = RunId.of('run_1');
export const BUILD = StationId.of('station_build');

const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const DEV = HarnessId.of('dev');

export type RepositoryNamed = 'api' | 'docs' | 'old';

/** A line with a backlog, the station that is tried and an end. */
export const lineWith = (input: {
  readonly repositories: readonly RepositoryNamed[];
  readonly tools?: readonly string[];
  readonly harness?: string;
}): LineMap =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    repositories: input.repositories.map((each) =>
      repositoryOf(Repository.of(`acme/${each}`)),
    ),
    stations: (['backlog', 'build', 'completed'] as const).map(
      (key, position) =>
        stationOf({
          id: StationId.of(`station_${key}`),
          key: StationKey.of(key),
          name: StationName.of(key),
          position,
          ...(key === 'build'
            ? {
                harness: HarnessId.of(input.harness ?? DEV.value),
                tools: (input.tools ?? []).map((each) => Tool.of(each)),
              }
            : { kind: key }),
        }),
    ),
  });

/** What the run left: null where nothing says. */
export const factsOf = (input: {
  readonly workspace?: string;
  readonly ended?: boolean;
  readonly startedFrom?: Partial<NonNullable<RunFacts['startedFrom']>> | null;
}): RunFacts =>
  partial<RunFacts>({
    runId: ORIGINAL,
    workspaceId: WorkspaceId.of(input.workspace ?? WORKSPACE.value),
    ended: input.ended ?? true,
    startedFrom:
      input.startedFrom === null
        ? null
        : {
            attempt: 1,
            archiveId: 'archive_1',
            archiveRestoredFrom: WorkingCopyRequirement.spotlight(),
            at: NOW,
            checkouts: [],
            ...input.startedFrom,
          },
  });

const SCREENSHOT = Attachment.of({
  id: '5f0c1d84-9c2e-4c8b-9a3d-2b7e6d5a1f47',
  name: 'queue-stuck.png',
  contentType: 'image/png',
  size: 2_048,
});

/** The order of the run that is tried, for a task or for a chat. */
export const orderedBefore = (input: {
  readonly forAChat?: boolean;
  readonly briefed?: boolean;
  readonly reviewing?: RepositoryNamed | null;
  readonly toolsOnMarks?: readonly string[];
}): Dispatch =>
  Dispatch.ordered({
    id: ORIGINAL,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    subject: input.forAChat
      ? { kind: 'chat', chatId: ChatId.of('chat_1') }
      : {
          kind: 'task',
          taskId: TaskId.of('task_1'),
          revision: TaskRevision.of(1),
          stationId: BUILD,
          driver: 'line',
        },
    configuredAs: null,
    briefedTask:
      input.briefed === false || input.forAChat
        ? null
        : BriefedTask.of({
            stationId: BUILD,
            title: 'Drain the queue',
            description: null,
            reviewing: input.reviewing
              ? Repository.of(`acme/${input.reviewing}`)
              : null,
            attachments: [SCREENSHOT],
            notes: [],
            openReviewComments: [],
          }),
    toolsOnMarks: (input.toolsOnMarks ?? []).map((each) => Tool.of(each)),
    order: runOrderOf(ORIGINAL),
    now: NOW,
  }).enqueuedAsRun();

const declaration = (
  tool: string,
  readOnly: boolean,
  approval: { because: string } | null = null,
): ToolDeclaration => ({
  tool,
  integrationName: tool.split('.')[0] ?? tool,
  description: `Uses ${tool}.`,
  inputs: [],
  approval,
  inferredOutput: null,
  readOnly,
});

const DECLARED: readonly ToolDeclaration[] = [
  declaration('linear.comment', false),
  declaration('sentry.latest', true),
  declaration('sentry.issue', true, { because: 'It reads private data.' }),
];

export interface TrialWorld {
  readonly facts: RunFacts | null;
  readonly original: Dispatch | null;
  /** The notes of its task, or null where the task is gone. */
  readonly notes: readonly TaskNote[] | null;
  readonly pullRequestBefore: boolean;
  /** Whether the line has the station now. */
  readonly live: boolean;
  /** The line as the trial tries it, or null where the change no longer fits. */
  readonly candidate: LineMap | null;
  readonly filesStored: boolean;
  readonly accepted: boolean;
  /** When the runner had its working copy ready, by the runner's clock. */
  readonly readyAt: Date | null;
}

const COMMAND = { executable: 'dev-agent', args: ['--acp'] };

const orderingOfStations = (): StationOrdering =>
  new StationOrdering(
    { current: () => HarnessCatalogue.of([DEV]) },
    {
      skillsFor: () => ({ directory: '.claude/skills', readByHarness: true }),
      skillHomes: () => ['.claude/skills'],
      settingFiles: () => [],
      defaultHarness: () => DEV,
      commandFor: (id) => (id.equals(DEV) ? COMMAND : null),
      ...cannedReadyProfiles(),
      preparedFor: (id) =>
        id.equals(DEV) ? { command: COMMAND, setup: null } : null,
      catalogue: () => [],
    },
    { named: () => null },
    partial<StationSkills>({ readyAt: async () => [] }),
    new RunCatalog({
      resolve: async () => ({ tools: [], skills: [], denied: [] }),
      call: async () => ({ kind: 'answered', output: null }),
    }),
    { named: async () => null },
    new Sha256ContentHash(),
    { boundIn: async () => [] },
    { isConnected: async () => true },
    { problemsIn: () => [], standingAt: async () => [] },
  );

interface TrialsOver {
  readonly trials: StationTrials;
  /** The trials that were recorded, by their run. */
  readonly recorded: ReadonlyMap<string, Dispatch>;
  end(runId: string): void;
}

export const trialsOver = (world: () => TrialWorld): TrialsOver => {
  const recorded = new Map<string, Dispatch>();
  const stationIn = (line: LineMap) => {
    const station = line.stationAt(BUILD);

    if (!station) {
      throw new Error('the line has no station to try');
    }

    return station;
  };
  const line = lineWith({ repositories: ['api'] });

  return {
    recorded,
    end: (runId: string) => {
      const trial = recorded.get(runId);

      if (trial) {
        recorded.set(
          runId,
          trial.ended(
            DispatchEnding.of({
              endedAt: NOW,
              outcome: 'completed',
              failure: null,
              stopped: false,
            }),
            false,
          ),
        );
      }
    },
    trials: new StationTrials(
      {
        of: async (runs) => {
          const { facts } = world();

          return facts && runs.some((each) => each.equals(facts.runId))
            ? [facts]
            : [];
        },
      },
      {
        find: async (id) =>
          id.equals(ORIGINAL)
            ? world().original
            : (recorded.get(id.value) ?? null),
        // A run is recorded once, as the database does.
        add: async (trial) => {
          if (recorded.has(trial.id.value)) {
            throw new DispatchVersionConflictError(trial.id.value);
          }
          recorded.set(trial.id.value, trial);
        },
        save: async (trial) => {
          recorded.set(trial.id.value, trial);
        },
      },
      partial<TaskRepository>({
        find: async () => {
          const { notes, pullRequestBefore } = world();

          return notes
            ? partial<Task>({
                title: TaskTitle.of('Drain the queue'),
                description: null,
                base: null,
                notes,
                openedAPullRequestBefore: () => pullRequestBefore,
              })
            : null;
        },
      }),
      partial<CandidateLines>({
        live: async () =>
          world().live ? { line, station: stationIn(line) } : null,
        withStation: async () => {
          const { candidate } = world();

          return candidate
            ? { ok: true, line: candidate, station: stationIn(candidate) }
            : { ok: false, problems: [] };
        },
      }),
      orderingOfStations(),
      new TeamIntegrations({
        provided: async (_team, tools) =>
          DECLARED.filter((each) => tools.includes(each.tool)),
        toolsOnMarks: async () => {
          throw new Error('a trial reads the tools that its original had');
        },
        toolsOnAnyMark: async () => {
          throw new Error('a trial reads the tools that its original had');
        },
      }),
      {
        again: async (_place, chosen) => ({
          briefed: [],
          omitted: [...chosen.omitted],
          folder: null,
        }),
      },
      partial<AttachmentStorePort>({ stored: async () => world().filesStored }),
      {
        for: (taskId, runId) => `trace:${taskId.value}:${runId.value}`,
        forChat: (chatId, runId) => `trace:${chatId.value}:${runId.value}`,
      },
      partial<RunEvidencePort>({
        of: async () =>
          partial<NonNullable<Awaited<ReturnType<RunEvidencePort['of']>>>>({
            hunks: world().accepted
              ? [
                  {
                    id: 'hunk_1',
                    path: 'queue.ts',
                    index: 0,
                    header: '@@ -1 +1 @@',
                    lines: ['-drain()', '+drain(oldestFirst)'],
                  },
                ]
              : [],
          }),
      }),
      { now: () => NOW, sleep: async () => {} },
      partial<TouchedFiles>({ onTask: async () => [] }),
      partial<RunJournalsPort>({
        workingCopyReadyAt: async () => world().readyAt,
      }),
    ),
  };
};

export const requestOf = (
  runId: string,
  over: Partial<TrialRequest> = {},
): TrialRequest => ({
  runId,
  basedOn: ORIGINAL.value,
  workspaceId: WORKSPACE.value,
  lineId: 'line_1',
  stationId: BUILD.value,
  config: {},
  memories: [],
  followUp: null,
  upToItsAsk: false,
  ...over,
});

/** The outcome in a word: that it was ordered, or why it cannot be tried. */
export const saidOf = (ordering: TrialOrdering): string =>
  ordering.outcome === 'ordered' ? 'ordered' : ordering.reason;
