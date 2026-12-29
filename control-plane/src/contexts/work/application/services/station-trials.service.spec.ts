import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import type { HarnessProfileShape } from '@runs/application/contracts/harness-profile.contract';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { RunFacts } from '@runs/application/ports/run-facts.port';
import type { RunJournalsPort } from '@runs/application/ports/run-journals.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ToolDeclaration } from '@work/application/contracts/tools.contract';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { HarnessCataloguePort } from '@work/application/ports/harness-catalogue.port';
import type { NamedMemory } from '@work/application/ports/memories-briefed-before.port';
import type { RunEvidencePort } from '@work/application/ports/run-evidence.port';
import { cannedReadyProfiles } from '@work/application/ports/runs.fake-spec';
import type { PlannedMemorySet } from '@work/application/ports/station-memories.port';
import type { TrialOrdering } from '@work/application/ports/station-trials.port';
import type { BriefedContext } from '@work/application/ports/team-memories.port';
import { candidateOf } from '@work/application/services/candidate-lines.fake-spec';
import type { CandidateLines } from '@work/application/services/candidate-lines.service';
import { RunCatalog } from '@work/application/services/run-catalog.service';
import { StationOrdering } from '@work/application/services/station-ordering';
import type { StationSkills } from '@work/application/services/station-skills.service';
import { StationTrials } from '@work/application/services/station-trials.service';
import { TeamIntegrations } from '@work/application/services/team-integrations.service';
import type { TouchedFiles } from '@work/application/services/touched-files';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskNote } from '@work/domain/entities/task-note.entity';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { runOrderOf } from '@work/domain/value-objects/dispatch-order.fake-spec';
import { HarnessCatalogue } from '@work/domain/value-objects/harness-catalogue.vo';
import {
  lineMapOf,
  repositoryOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import type { Station } from '@work/domain/value-objects/station.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const NOW = new Date('2026-10-01T09:00:00.000Z');
const BUILD = StationId.of('station_build');
const ORIGINAL = RunId.of('run_1');
const API = 'a'.repeat(40);

const DEV = { id: HarnessId.of('dev') };

const harnesses: HarnessCataloguePort = {
  current: () => HarnessCatalogue.of([DEV.id]),
};

const commandFor: HarnessLaunchPort['commandFor'] = (id, chosen) =>
  id.equals(DEV.id)
    ? {
        executable: 'dev-agent',
        args: ['--acp'],
        ...(chosen.model ? { env: { DEV_MODEL: chosen.model.value } } : {}),
      }
    : null;

const launch: HarnessLaunchPort = {
  skillsFor: () => ({ directory: '.claude/skills', readByHarness: true }),
  skillHomes: () => ['.claude/skills'],
  settingFiles: () => ['claude/settings.json'],
  defaultHarness: () => DEV.id,
  commandFor,
  ...cannedReadyProfiles(),
  preparedFor: (id, chosen) => {
    const command = commandFor(id, chosen);

    return command
      ? {
          command,
          setup: chosen.profile
            ? {
                files: [
                  {
                    path: 'dev/servers.json',
                    text: chosen.profile.mcpServers
                      .map((each) => each.name)
                      .join(','),
                  },
                ],
                mcpServers: chosen.profile.mcpServers.map((server) => ({
                  name: server.name,
                  command: server.command,
                  args: [...server.args],
                  env: Object.entries(server.env).map(([name, value]) => ({
                    name,
                    value,
                  })),
                })),
                askKinds: ['execute'],
              }
            : null,
        }
      : null;
  },
  catalogue: () => [],
};

const LINEAR: HarnessProfileShape = {
  key: 'linear',
  rules: [],
  mcpServers: [
    {
      name: 'linear',
      command: 'npx',
      args: ['-y', 'linear-mcp'],
      env: { LINEAR_API_KEY: 'secret.LINEAR_API_KEY' },
    },
  ],
  native: {},
  secrets: [],
  sandboxEnv: [{ variable: 'APP_KEY', secret: SecretName.of('DEV_APP_KEY') }],
};

const SCREENSHOT = Attachment.of({
  id: '5f0c1d84-9c2e-4c8b-9a3d-2b7e6d5a1f47',
  name: 'queue-stuck.png',
  contentType: 'image/png',
  size: 2_048,
});

const station = (
  id: StationId,
  key: string,
  position: number,
  extra: Partial<Parameters<typeof stationOf>[0]> = {},
) =>
  stationOf({
    id,
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    color: '#a3a8b0',
    ...extra,
  });

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  repositories: [repositoryOf(Repository.of('acme/api'), { setup: 'npm ci' })],
  stations: [
    station(StationId.of('station_backlog'), 'backlog', 0, { kind: 'backlog' }),
    station(BUILD, 'build', 1, {
      harness: HarnessId.of('dev'),
      diffs: true,
      check: 'npm test',
      profile: ProfileKey.of('linear'),
      tools: [Tool.of('linear.comment'), Tool.of('catalog.web-search@1.1.0')],
    }),
    station(StationId.of('station_completed'), 'completed', 2, {
      kind: 'completed',
    }),
  ],
});

const BRIEFED = BriefedTask.of({
  stationId: BUILD,
  title: 'Drain the queue',
  description: 'It stalls on restart.',
  reviewing: null,
  attachments: [SCREENSHOT],
  notes: [],
  openReviewComments: [],
});

const ORIGINAL_MEMORIES = BriefedMemories.of({
  briefed: [{ id: 'memory_1', key: 'memory-1' }],
  omitted: [{ id: 'memory_2', key: 'memory-2' }],
});

const originalDispatch = (toolsOnMarks: readonly Tool[] = []) =>
  Dispatch.ordered({
    id: ORIGINAL,
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    subject: {
      kind: 'task',
      taskId: TaskId.of('task_1'),
      revision: TaskRevision.of(1),
      stationId: BUILD,
      driver: 'line' as const,
    },
    configuredAs: null,
    briefedTask: BRIEFED,
    briefedMemories: ORIGINAL_MEMORIES,
    toolsOnMarks,
    order: runOrderOf(ORIGINAL),
    now: NOW,
  }).enqueuedAsRun();

const ORIGINAL_CHECKOUT = { path: 'api', repository: 'acme/api', commit: API };

const buildOf = (line: LineMap): Station => {
  const station = line.stationAt(BUILD);

  if (!station) {
    throw new Error('expected the build station');
  }

  return station;
};

const factsOf = (over: Partial<RunFacts> = {}): RunFacts =>
  partial<RunFacts>({
    runId: ORIGINAL,
    workspaceId: WorkspaceId.of('ws_1'),
    ended: true,
    startedFrom: {
      attempt: 1,
      archiveId: 'archive_1',
      archiveRestoredFrom: WorkingCopyRequirement.spotlight(),
      at: NOW,
      checkouts: [ORIGINAL_CHECKOUT],
    },
    ...over,
  });

let facts: RunFacts | null = null;
let readyAt: Date | null = null;
let candidate: LineMap = LINE;
let gone: string[] = [];
let taskGone = false;
let taskNotes: TaskNote[] = [];
let toolsOnMarks: Tool[] = [];
let pullRequestBefore = true;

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
  declaration('sentry.get-latest-event', true),
  declaration('sentry.get-issue', true, { because: 'It reads private data.' }),
];
let trials: Dispatch[] = [];
let awaitingAsked: string[] = [];
let connected = true;
let requestedAgain: {
  place: BriefedContext;
  briefed: readonly NamedMemory[];
  planned: readonly PlannedMemorySet[] | null;
}[] = [];
let plannedAtStation: (readonly PlannedMemorySet[])[] = [];

const trialsOf = () =>
  new StationTrials(
    { of: async () => (facts ? [facts] : []) },
    {
      find: async (id: RunId) =>
        id.equals(ORIGINAL)
          ? originalDispatch(toolsOnMarks)
          : (trials.find((each) => each.id.equals(id)) ?? null),
      add: async (trial: Dispatch) => {
        trials.push(trial);
      },
      save: async (trial: Dispatch) => {
        trials = trials.map((each) =>
          each.id.equals(trial.id) ? trial : each,
        );
      },
    },
    partial<TaskRepository>({
      find: async () =>
        taskGone
          ? null
          : partial<Task>({
              title: TaskTitle.of('Drain the queue'),
              description: null,
              notes: taskNotes,
              openedAPullRequestBefore: (at: Date) =>
                pullRequestBefore && at.getTime() === NOW.getTime(),
            }),
    }),
    partial<CandidateLines>({
      live: async () => ({ line: LINE, station: buildOf(LINE) }),
      withStation: async () => ({
        ok: true,
        line: candidate,
        station: buildOf(candidate),
      }),
    }),
    new StationOrdering(
      harnesses,
      launch,
      { named: () => null },
      partial<StationSkills>({ readyAt: async () => [] }),
      new RunCatalog({
        resolve: async () => ({
          tools: [],
          skills: [],
          denied: [
            {
              id: 'catalog.web-search@1.1.0',
              reason: 'unknown',
              because: 'Catalog has no item catalog.web-search@1.1.0.',
            },
          ],
        }),
        call: async () => ({ kind: 'answered', output: null }),
      }),
      {
        named: async (_team, key) => (key === 'linear' ? LINEAR : null),
      },
      new Sha256ContentHash(),
      {
        boundIn: async (_workspace, names) => {
          awaitingAsked.push(...names);
          return names.map((name) => ({
            name,
            bindings: [],
            awaitingValue: true,
            allowsSandbox: false,
          }));
        },
      },
      { isConnected: async () => connected },
      {
        problemsIn: () => [],
        standingAt: async (_place, planned) => {
          plannedAtStation.push(planned);
          return planned.length > 0
            ? [{ key: 'delivery/retries', digest: 'b'.repeat(64) }]
            : [];
        },
      },
    ),
    new TeamIntegrations({
      provided: async (_team, tools) =>
        DECLARED.filter((each) => tools.includes(each.tool)),
      toolsOnMarks: async () => {
        throw new Error('a trial reads the tools its original had');
      },
      toolsOnAnyMark: async () => {
        throw new Error('a trial reads the tools its original had');
      },
    }),
    {
      again: async (place, chosen, _asOf, planned) => {
        requestedAgain.push({
          place,
          briefed: chosen.briefed,
          planned: planned?.memories ?? null,
        });
        return {
          briefed: [
            {
              id: 'memory_1',
              key: 'memory-1',
              body: 'Queues drain oldest first.',
            },
          ],
          omitted: [...chosen.omitted],
          folder: null,
        };
      },
    },
    partial<AttachmentStorePort>({
      stored: async (_workspace: WorkspaceId, ids: readonly AttachmentId[]) =>
        !ids.some((each) => gone.includes(each.value)),
    }),
    {
      for: (taskId, runId) => `trace:${taskId.value}:${runId.value}`,
      forChat: (chatId, runId) => `trace:${chatId.value}:${runId.value}`,
    },
    partial<RunEvidencePort>({
      of: async () => ({
        runId: ORIGINAL.value,
        taskId: 'task_1',
        title: 'Drain the queue',
        description: null,
        branch: null,
        base: null,
        steps: [],
        blockedTools: [],
        trial: true,
        handover: null,
        ownChange: null,
        stationRound: null,
        hunks: [
          {
            id: 'h1',
            path: 'api/queue.ts',
            index: 0,
            header: '@@ -1 +1 @@',
            lines: ['-drain()', '+drain(oldestFirst)'],
          },
        ],
      }),
    }),
    { now: () => NOW, sleep: async () => {} },
    partial<TouchedFiles>({ onTask: async () => [] }),
    partial<RunJournalsPort>({ workingCopyReadyAt: async () => readyAt }),
  );

const request = (
  over: {
    runId?: string;
    followUp?: 'accepted' | 'sent-back' | null;
    upToItsAsk?: boolean;
    memories?: readonly PlannedMemorySet[];
  } = {},
) => ({
  runId: over.runId ?? 'run_2',
  basedOn: ORIGINAL.value,
  workspaceId: 'ws_1',
  lineId: 'line_1',
  stationId: BUILD.value,
  config: {},
  followUp: over.followUp ?? null,
  upToItsAsk: over.upToItsAsk ?? false,
  memories: over.memories ?? [],
});

const ordered = (
  ordering: TrialOrdering,
): Extract<TrialOrdering, { outcome: 'ordered' }> => {
  if (ordering.outcome !== 'ordered') {
    throw new Error(`the trial was not ordered: ${ordering.reason}`);
  }
  return ordering;
};

const reasonOf = (ordering: TrialOrdering) =>
  ordering.outcome === 'untrialable' ? ordering.reason : null;

describe('StationTrials', () => {
  beforeEach(() => {
    awaitingAsked = [];
    connected = true;
    facts = factsOf();
    readyAt = null;
    candidate = LINE;
    trials = [];
    requestedAgain = [];
    plannedAtStation = [];
    gone = [];
    taskGone = false;
    taskNotes = [];
    toolsOnMarks = [];
    pullRequestBefore = true;
  });

  it('sends a trial to the store its archive is in, not where the line keeps working copies now', async () => {
    facts = factsOf({
      startedFrom: {
        attempt: 1,
        archiveId: 'archive_1',
        archiveRestoredFrom: WorkingCopyRequirement.in(
          WorkingCopyStoreName.of('pando-eu'),
        ),
        at: NOW,
        checkouts: [ORIGINAL_CHECKOUT],
      },
    });

    const trial = ordered(await trialsOf().order(request()));

    expect(trial.order.placement.workingCopies).toEqual({
      kind: 'store',
      store: 'pando-eu',
    });
    expect(trial.order.restore).toEqual({ archive: 'archive_1' });
  });

  it('orders a trial of the run under the candidate, starting where the run started', async () => {
    candidate = candidateOf(LINE, BUILD, {
      model: HarnessModel.of('dev-large'),
    });

    const trial = ordered(await trialsOf().order(request()));
    const spec = trial.order.spec;

    expect(trial.order).toMatchObject({
      runId: 'run_2',
      workspaceId: 'ws_1',
      team: 'team_1',
      priority: -1,
      restore: { archive: 'archive_1' },
      refusal: null,
    });
    expect(trial.checkouts).toEqual([
      { path: 'api', commit: API, repository: 'acme/api' },
    ]);
    expect(trial.movesOnAfter).toEqual([]);
    expect(trial.asOf).toEqual(NOW);
    expect(trial.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(spec.checkouts).toEqual([
      {
        remote: 'spotlight:repository',
        repository: 'acme/api',
        path: 'api',
        ref: API,
        setup: 'npm ci',
      },
    ]);
    expect(spec.resume).toEqual({});
    expect(spec.command.env).toMatchObject({ DEV_MODEL: 'dev-large' });
    expect(spec.diffs).toBe(true);
    expect(spec.check).toBe('npm test');
    expect(spec.attachments).toEqual([
      { id: SCREENSHOT.id.value, path: expect.any(String) as unknown },
    ]);
    expect(spec.briefing).toContain('## Drain the queue');
    expect(trials[0]?.subject).toMatchObject({
      kind: 'trial',
      basedOn: ORIGINAL,
      asOf: NOW,
      repositories: [{ path: 'api', repository: Repository.of('acme/api') }],
    });
    expect(trials[0]?.configuredAs?.fingerprint).toBe(trial.fingerprint);
  });

  it('orders the trial against its remotes as they were when the run started by the runner’s clock, which git’s commit times are on, not the control plane’s (R11-P3-53)', async () => {
    readyAt = new Date(NOW.getTime() - 29 * 24 * 60 * 60 * 1000);

    const trial = ordered(await trialsOf().order(request()));

    expect(trial.asOf).toEqual(readyAt);
    expect(trials[0]?.subject).toMatchObject({ kind: 'trial', asOf: NOW });
    expect(ordered(await trialsOf().order(request())).asOf).toEqual(readyAt);
  });

  it('orders the trial to serve the base branch where the run saw it start', async () => {
    const BASE = 'b'.repeat(40);
    facts = factsOf({
      startedFrom: {
        attempt: 1,
        archiveId: 'archive_1',
        archiveRestoredFrom: WorkingCopyRequirement.spotlight(),
        at: NOW,
        checkouts: [{ ...ORIGINAL_CHECKOUT, base: BASE }],
      },
    });

    const trial = ordered(await trialsOf().order(request()));

    expect(trial.checkouts).toEqual([
      { path: 'api', commit: API, repository: 'acme/api', base: BASE },
    ]);

    const again = ordered(await trialsOf().order(request()));

    expect(again.checkouts).toEqual(trial.checkouts);
  });

  it('briefs a trial of the follow-up with the change people accepted, or with what they said when they sent the run back', async () => {
    taskNotes = [
      TaskNote.of({
        position: NotePosition.of(0),
        station: StationName.of('Build'),
        stationId: BUILD,
        body: TaskNoteBody.of('Done.'),
        at: NOW,
        voice: Voice.station(ORIGINAL),
        kind: 'passed',
      }),
      TaskNote.of({
        position: NotePosition.of(1),
        station: StationName.of('Build'),
        stationId: BUILD,
        body: TaskNoteBody.of('Drain oldest first.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_maya')),
        kind: 'message',
      }),
    ];

    const accepted = ordered(
      await trialsOf().order(request({ followUp: 'accepted' })),
    );
    const sentBack = ordered(
      await trialsOf().order(
        request({ runId: 'run_3', followUp: 'sent-back' }),
      ),
    );

    expect(accepted.order.spec.briefing).toContain('+drain(oldestFirst)');
    expect(sentBack.order.spec.briefing).toContain('> Drain oldest first.');
    expect(await trialsOf().followUpsOf(ORIGINAL.value)).toEqual({
      accepted: true,
      sentBack: true,
    });
  });

  it('refuses a follow-up whose answer is no longer there, recording nothing', async () => {
    expect(
      reasonOf(await trialsOf().order(request({ followUp: 'sent-back' }))),
    ).toBe('answer-gone');
    expect(trials).toEqual([]);
  });

  it('enables no tool that can change data, no MCP servers and no secrets for the trial, and never requests where it started', async () => {
    const spec = ordered(await trialsOf().order(request())).order.spec;

    expect(spec.manifest).toBeUndefined();
    expect(spec.catalog).toBeUndefined();
    expect(spec.injectedSecrets).toBeUndefined();
    expect(spec.sandboxEnv).toBeUndefined();
    expect(spec.startingPoint).toBeUndefined();
    expect(spec.harnessSetup).toEqual({
      files: [{ path: 'dev/servers.json', text: '' }],
      mcpServers: [],
      askKinds: ['execute'],
    });
  });

  it('orders a trial while a secret of its profile awaits a value, since a trial injects no secrets', async () => {
    const trial = ordered(await trialsOf().order(request()));

    expect(trial.order.refusal).toBeNull();
    expect(awaitingAsked).toEqual([]);
  });

  it('refuses a trial that checks out repositories in a workspace that has not connected GitHub, saying how to connect it', async () => {
    connected = false;

    const trial = ordered(await trialsOf().order(request()));

    expect(trial.order.refusal).toEqual([
      {
        description:
          'Spotlight can’t check out acme/api, because this workspace hasn’t connected GitHub. Choose **Connect GitHub** on the team’s Integrations settings and install the GitHub App on the repository.',
      },
    ]);
  });

  it('enables the integration tools of the station and of its original’s marks that change nothing, and briefs the agent on them', async () => {
    toolsOnMarks = [
      Tool.of('sentry.get-latest-event'),
      Tool.of('sentry.get-issue'),
    ];
    candidate = candidateOf(LINE, BUILD, {
      tools: [Tool.of('linear.comment'), Tool.of('open-tasks')],
    });

    const spec = ordered(await trialsOf().order(request())).order.spec;

    expect(spec.manifest).toEqual([
      expect.objectContaining({
        name: 'sentry.get-latest-event',
        integration: 'sentry',
        readOnly: true,
      }),
    ]);
    expect(spec.catalog).toBeUndefined();
    expect(spec.briefing).toContain('## Tools');
    expect(spec.briefing).not.toContain('linear');
  });

  it('names the tools of the station that the trial leaves out, also when it reads the trial back', async () => {
    toolsOnMarks = [
      Tool.of('sentry.get-latest-event'),
      Tool.of('sentry.get-issue'),
    ];
    candidate = candidateOf(LINE, BUILD, {
      tools: [Tool.of('linear.comment'), Tool.of('pull-request')],
    });

    const first = ordered(await trialsOf().order(request()));
    const again = ordered(await trialsOf().order(request()));

    expect(first.blockedTools).toEqual(['linear.comment', 'sentry.get-issue']);
    expect(again.blockedTools).toEqual(first.blockedTools);
    expect(again.asOf).toEqual(first.asOf);
  });

  it('keeps the pull-request tool for its runner to stand in for, and holds done to it where the task had no pull request when the original started (R11-P1-90)', async () => {
    candidate = candidateOf(LINE, BUILD, {
      tools: [Tool.of('linear.comment'), Tool.of('pull-request')],
    });
    pullRequestBefore = false;

    const owed = ordered(await trialsOf().order(request()));

    expect(owed.order.spec.manifest).toEqual([
      expect.objectContaining({ name: 'pull-request', standIn: true }),
    ]);
    expect(owed.order.spec.briefing).toContain('pull-request');
    expect(owed.order.spec.handover.owesPullRequest).toBe(true);
    expect(owed.blockedTools).toEqual(['linear.comment']);

    pullRequestBefore = true;
    const opened = ordered(await trialsOf().order(request({ runId: 'run_3' })));

    expect(opened.order.spec.handover.owesPullRequest).toBeUndefined();
  });

  it('briefs the memories the original was briefed with, never searching afresh', async () => {
    const spec = ordered(await trialsOf().order(request())).order.spec;

    expect(requestedAgain).toEqual([
      {
        place: {
          teamId: TeamId.of('team_1'),
          lineId: 'line_1',
          stationId: 'station_build',
          repositories: [Repository.of('acme/api')],
        },
        briefed: [{ id: 'memory_1', key: 'memory-1' }],
        planned: null,
      },
    ]);
    expect(spec.briefing).toContain('Queues drain oldest first.');
    expect(trials[0]?.briefedMemories.value).toEqual(ORIGINAL_MEMORIES.value);
    expect(trials[0]?.pullEvents()).toEqual([]);
  });

  it('briefs a candidate’s trial with the memory sets its plan changes, and fingerprints it with them', async () => {
    const memories = [
      {
        line: 'delivery',
        station: null,
        files: { retries: 'Uploads retry.\n' },
      },
    ];
    const plain = ordered(await trialsOf().order(request()));
    const planned = ordered(
      await trialsOf().order(request({ runId: 'run_3', memories })),
    );

    expect(requestedAgain.map((each) => each.planned)).toEqual([
      null,
      memories,
    ]);
    expect(plannedAtStation).toContainEqual(memories);
    expect(planned.fingerprint).not.toEqual(plain.fingerprint);
  });

  it.each([
    [
      'unknown-run',
      () => {
        facts = null;
      },
    ],
    [
      'no-starting-point',
      () => {
        facts = factsOf({ startedFrom: null });
      },
    ],
    [
      'archive-gone',
      () => {
        facts = factsOf({
          startedFrom: {
            attempt: 1,
            archiveId: 'archive_1',
            archiveRestoredFrom: null,
            at: NOW,
            checkouts: [],
          },
        });
      },
    ],
    [
      'still-running',
      () => {
        facts = factsOf({ ended: false });
      },
    ],
    [
      'attachments-gone',
      () => {
        gone = [SCREENSHOT.id.value];
      },
    ],
    [
      'task-gone',
      () => {
        taskGone = true;
      },
    ],
    [
      'cannot-start',
      () => {
        candidate = candidateOf(LINE, BUILD, {
          harness: HarnessId.of('missing'),
        });
      },
    ],
  ] as const)('refuses a trial as %s', async (reason, given) => {
    given();

    expect(reasonOf(await trialsOf().order(request()))).toBe(reason);
    expect(trials).toEqual([]);
  });

  it('orders a trial of a run that went on with a person’s reply only up to its first ask, when asked to (R10-18)', async () => {
    const asked = TaskNote.of({
      position: NotePosition.of(0),
      station: StationName.of('Build'),
      stationId: BUILD,
      body: TaskNoteBody.of('Is the queue meant to drain oldest first?'),
      at: NOW,
      voice: Voice.station(ORIGINAL),
      kind: 'asked',
    });
    const wentOn = (position: number) =>
      TaskNote.of({
        position: NotePosition.of(position),
        station: StationName.of('Build'),
        stationId: BUILD,
        body: TaskNoteBody.of('Drained newest first, as told.'),
        at: NOW,
        voice: Voice.station(ORIGINAL),
        kind: 'passed',
      });

    taskNotes = [asked, wentOn(1)];

    expect(
      reasonOf(await trialsOf().order(request({ upToItsAsk: true }))),
    ).toBe('asked-a-person');

    taskNotes = [
      asked,
      TaskNote.of({
        position: NotePosition.of(1),
        station: StationName.of('Build'),
        stationId: BUILD,
        body: TaskNoteBody.of('No: drain newest first.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_maya')),
        kind: 'message',
      }),
      wentOn(2),
      TaskNote.of({
        position: NotePosition.of(3),
        station: StationName.of('Build'),
        stationId: BUILD,
        body: TaskNoteBody.of('Thanks.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_maya')),
        kind: 'message',
      }),
    ];

    expect(reasonOf(await trialsOf().order(request()))).toBe('asked-a-person');
    expect(trials).toEqual([]);

    ordered(await trialsOf().order(request({ upToItsAsk: true })));
    const sentBack = ordered(
      await trialsOf().order(
        request({ runId: 'run_3', followUp: 'sent-back', upToItsAsk: true }),
      ),
    );

    expect(trials).toHaveLength(2);
    expect(sentBack.order.spec.briefing).toContain('> No: drain newest first.');
    expect(sentBack.order.spec.briefing).not.toContain('Thanks.');
  });

  it('answers a repeated order with the order it stored, and refuses an id that tries another run', async () => {
    const first = await trialsOf().order(request());

    facts = null;

    expect(await trialsOf().order(request())).toEqual(first);
    await expect(
      trialsOf().order({ ...request(), basedOn: 'run_elsewhere' }),
    ).rejects.toThrow(InconsistentStateError);
    expect(trials).toHaveLength(1);
  });

  it('withdraws a trial that was never queued', async () => {
    await trialsOf().order(request());
    await trialsOf().withdraw('run_2');

    expect(trials[0]?.refusedBecause).toBe('withdrawn');
    expect(reasonOf(await trialsOf().order(request()))).toBe('cannot-start');
  });
});
