import type {
  CatalogRequest,
  ResolvedItems,
} from '@catalog/application/contracts/catalog.contract';
import type { InstallationPermissionsDto } from '@github/application/ports/installation-permissions.port';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import type { HarnessProfileShape } from '@runs/application/contracts/harness-profile.contract';
import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import type { RunSpecShape } from '@runs/application/contracts/run-spec.contract';
import type {
  HarnessLaunchPort,
  SkillsHome,
} from '@runs/application/ports/harness-launch.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import {
  HANDING_OVER,
  OPENING_PULL_REQUESTS,
  PROPOSING_TASKS,
  USING_TOOLS,
} from '@shared-kernel/domain/built-in-skills';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentCommand } from '@shared-kernel/domain/value-objects/agent-command.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { SkillKey } from '@shared-kernel/domain/value-objects/skill-key.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ReadySkillFolder } from '@work/application/dto/ready-skill.dto';
import type { BuiltInSkillsPort } from '@work/application/ports/built-in-skills.port';
import type { HarnessCataloguePort } from '@work/application/ports/harness-catalogue.port';
import {
  cannedReadyProfiles,
  recordingRuns,
} from '@work/application/ports/runs.fake-spec';
import type { StationMemory } from '@work/application/ports/station-memories.port';
import type {
  BriefingContext,
  BriefingSelection,
  TouchedFile,
} from '@work/application/ports/team-memories.port';
import { DispatchTask } from '@work/application/services/dispatch-task.service';
import type { OrderedRun } from '@work/application/services/ordered-run';
import { RunCatalog } from '@work/application/services/run-catalog.service';
import type { StationSkills } from '@work/application/services/station-skills.service';
import type { TeamIntegrations } from '@work/application/services/team-integrations.service';
import type { TouchedFiles } from '@work/application/services/touched-files';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { HarnessCatalogue } from '@work/domain/value-objects/harness-catalogue.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import {
  lineMapOf,
  type RepositorySpec,
  repositoryOf,
  routesOf,
  stationOf,
  stationWith,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { Mark } from '@work/domain/value-objects/mark.vo';
import type { Station } from '@work/domain/value-objects/station.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});

const NOW = new Date('2026-08-28T12:00:00.000Z');

const written = (order?: RunOrderContract): RunSpecShape => {
  if (!order) {
    throw new Error('nothing was queued');
  }
  return order.spec;
};

const refusedAs = (order?: RunOrderContract) =>
  order?.refusal?.map((each) => each.description) ?? [];

const DEV = { id: HarnessId.of('dev') };

const DEV_EXECUTABLE = 'dev-agent';
const DEV_ARGS = ['--acp'];

const harnesses: HarnessCataloguePort = {
  current: () => HarnessCatalogue.of([DEV.id]),
};

let skillsHome: SkillsHome = {
  directory: '.claude/skills',
  readByHarness: true,
};

const commandFor: HarnessLaunchPort['commandFor'] = (id, chosen) =>
  id.equals(DEV.id)
    ? {
        executable: DEV_EXECUTABLE,
        args: DEV_ARGS,
        ...(chosen.model ? { env: { DEV_MODEL: chosen.model.value } } : {}),
      }
    : null;

let readyAs: Parameters<typeof cannedReadyProfiles>[0] = {};

const launch: HarnessLaunchPort = {
  skillsFor: () => skillsHome,
  skillHomes: () => ['.claude/skills', '.spotlight/skills'],
  defaultHarness: () => DEV.id,
  settingFiles: () => ['claude/settings.json', 'codex/config.toml'],
  commandFor,
  readyProfile: (shape) => cannedReadyProfiles(readyAs).readyProfile(shape),
  preparedFor: (id, chosen) => {
    const command = commandFor(id, chosen);

    return command
      ? {
          command,
          setup: chosen.profile
            ? {
                files: [
                  { path: 'dev/settings.json', text: chosen.profile.key.value },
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

let teamProfiles: Record<string, HarnessProfileShape> = {};

const profiles = {
  named: async (_teamId: TeamId, key: string) => teamProfiles[key] ?? null,
};

const at = (
  id: string,
  name: string,
  position: number,
  harness?: HarnessId,
  passesTo: string[] = [],
  enables: { tools?: string[]; skills?: SkillKey[] } = {},
) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(name.toLowerCase()),
    name: StationName.of(name),
    position,
    color: '#a3a8b0',
    harness,
    routes: routesOf({ stations: passesTo.map(StationId.of) }),
    kind:
      position === 0 ? 'backlog' : name === 'Completed' ? 'completed' : 'work',
    tools: (enables.tools ?? []).map((each) => Tool.of(each)),
    skills: enables.skills ?? [],
  });

const stations = [
  at('station_1', 'Backlog', 0, undefined, ['station_2']),
  at('station_2', 'Triage', 1, DEV.id, ['station_3']),
  at('station_3', 'Spec', 2, DEV.id),
  at('station_4', 'Completed', 3),
];

const triage = (enables: { tools?: string[]; skills?: SkillKey[] }) =>
  at('station_2', 'Triage', 1, DEV.id, ['station_3'], enables);

const task = (stationId: string, title = 'Fix the queue') =>
  Task.add({
    line: lineWith(),
    at: StationId.of(stationId),
    title: TaskTitle.of(title),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  });

let queued: RunOrderContract[] = [];
let ordered: OrderedRun[] = [];

const runs = recordingRuns({
  enqueue: async (order) => {
    queued.push(order);
    return { outcome: 'enqueued' };
  },
});

const ids: IdGeneratorPort = { generate: () => 'run_1' };

type RepositoryInput = string | RepositorySpec;

const WIDGETS: readonly RepositoryInput[] = ['acme/widgets'];

const repositoryConfig = (each: RepositoryInput): RepositorySpec =>
  typeof each === 'string' ? repositoryOf(Repository.of(each)) : each;

const lineWith = (
  changed?: Station,
  repositories: readonly RepositoryInput[] = [],
) =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('default'),
    name: LineName.of('Default'),
    repositories: repositories.map(repositoryConfig),
    stations: changed
      ? stations.map((each) => (each.id.equals(changed.id) ? changed : each))
      : stations,
  });

const BUILT_IN_SKILL_FOLDERS: ReadySkillFolder[] = [
  {
    skill: {
      key: HANDING_OVER.value,
      description: 'Passing a task on.',
      tools: [],
    },
    files: [
      { path: 'SKILL.md', text: `---\nname: ${HANDING_OVER.value}\n---\n` },
    ],
  },
  {
    skill: {
      key: OPENING_PULL_REQUESTS.value,
      description: 'Opening a pull request.',
      tools: [],
    },
    files: [
      {
        path: 'SKILL.md',
        text: `---\nname: ${OPENING_PULL_REQUESTS.value}\n---\n`,
      },
    ],
  },
  {
    skill: {
      key: PROPOSING_TASKS.value,
      description: 'Proposing tasks.',
      tools: [],
    },
    files: [
      { path: 'SKILL.md', text: `---\nname: ${PROPOSING_TASKS.value}\n---\n` },
    ],
  },
  {
    skill: {
      key: USING_TOOLS.value,
      description: 'Finding and calling tools.',
      tools: [],
    },
    files: [
      { path: 'SKILL.md', text: `---\nname: ${USING_TOOLS.value}\n---\n` },
    ],
  },
];

const BUILT_IN: BuiltInSkillsPort = {
  named: (key) =>
    BUILT_IN_SKILL_FOLDERS.find((each) => each.skill.key === key) ?? null,
};

let providedTools: DeclaredTool[] = [];
let providedRequested: string[] = [];
let toolsOnMarks: Record<string, string[]> = {};

const integrations = partial<TeamIntegrations>({
  provided: async (_line: unknown, tools: readonly Tool[]) => {
    providedRequested = tools.map((each) => each.value);
    return providedTools;
  },
  toolsOnMarks: async (_line: unknown, marks: readonly Mark[]) =>
    marks.flatMap((each) =>
      (toolsOnMarks[each.kind] ?? []).map((tool) => Tool.of(tool)),
    ),
});

let readySkills: ReadySkillFolder[] = [];

const teamSkills = partial<StationSkills>({
  readyAt: async (_line: LineMap, station: Station) =>
    readySkills.filter((each) =>
      station.skills.some((key) => key.value === each.skill.key),
    ),
});

const enabledTools = (order?: RunOrderContract) =>
  (order?.spec.manifest ?? []).map((each) => each.name);

const tracing = {
  for: (taskId: { value: string }, runId: { value: string }) =>
    `trace:${taskId.value}:${runId.value}`,
  forChat: (chatId: { value: string }, runId: { value: string }) =>
    `trace:${chatId.value}:${runId.value}`,
  of: (requester: { id: string }, runId: { value: string }) =>
    `trace:${requester.id}:${runId.value}`,
};

let resolvedItems: ResolvedItems = { tools: [], skills: [], denied: [] };
let catalogRequested: CatalogRequest[] = [];

const catalog = new RunCatalog({
  resolve: async (named) => {
    catalogRequested.push(named);
    return resolvedItems;
  },
  call: async () => ({ kind: 'answered', output: null }),
});

const WEB_SEARCH = {
  id: 'catalog.web-search@1.1.0',
  description: 'Search the web.',
  inputs: [
    {
      name: 'query',
      schema: { type: 'string' },
      description: null,
      required: true,
      defaulted: false,
      stdin: false,
    },
  ],
};

let briefedAt: BriefingContext[] = [];
let remembered: BriefingSelection = { briefed: [], omitted: [], folder: null };
let touchedOnTask: TouchedFile[] = [];
let memoryFails = false;
let awaitingValue: readonly string[] = [];
let sandboxNotAllowed: readonly string[] = [];
let granted: InstallationPermissionsDto | null = null;
let connected = true;
let standing: readonly StationMemory[] = [];
let standingAsked: string[] = [];

const dispatch = async (
  station: Station,
  existing?: Task,
  repositories?: readonly RepositoryInput[],
) => {
  const line = lineWith(station, repositories);
  const service = new DispatchTask(
    ids,
    harnesses,
    launch,
    tracing,
    BUILT_IN,
    teamSkills,
    integrations,
    { ofTask: async () => [] },
    catalog,
    profiles,
    {
      forBriefing: async (place: BriefingContext) => {
        briefedAt.push(place);
        if (memoryFails) {
          throw new Error('memory is down');
        }
        return remembered;
      },
    },
    partial<TouchedFiles>({ onTask: async () => touchedOnTask }),
    {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
    { inSavepoint: (work) => work() },
    new Sha256ContentHash(),
    {
      boundIn: async (_workspace, names) =>
        names.map((name) => ({
          name,
          bindings: [],
          awaitingValue: awaitingValue.includes(name),
          allowsSandbox: !sandboxNotAllowed.includes(name),
        })),
    },
    { of: async () => granted },
    { ofTeam: async () => [line] },
    { isConnected: async () => connected },
    {
      problemsIn: () => [],
      standingAt: async (place) => {
        standingAsked.push(place.stationId);
        return standing;
      },
    },
  );
  const working = existing ?? task(station.id.value);
  const runId = await service.runIdFor({ task: working, line });

  const found = runId
    ? await service.ordered({
        task: working.assignRun(runId, line),
        line,
        runId,
      })
    : null;

  if (found) {
    ordered.push(found);
    await runs.enqueue(found.order);
  }

  return runId;
};

describe('DispatchTask', () => {
  beforeEach(() => {
    awaitingValue = [];
    sandboxNotAllowed = [];
    granted = null;
    connected = true;
    standing = [];
    standingAsked = [];
    readyAs = {};
    briefedAt = [];
    remembered = { briefed: [], omitted: [], folder: null };
    touchedOnTask = [];
    queued = [];
    ordered = [];
    resolvedItems = { tools: [], skills: [], denied: [] };
    catalogRequested = [];
  });

  describe('what it enables from the catalog', () => {
    it('requests from the catalog only what the station names from it', async () => {
      await dispatch(
        triage({
          tools: ['pull-request', 'catalog.web-search@1.1.0'],
          skills: [SkillKey.of('catalog.research@1.0.0')],
        }),
      );

      expect(catalogRequested).toEqual([
        {
          tools: ['catalog.web-search@1.1.0'],
          skills: ['catalog.research@1.0.0'],
        },
      ]);
    });

    it('requests nothing from it where the station names nothing from it', async () => {
      await dispatch(triage({ tools: ['pull-request'] }));

      expect(catalogRequested).toEqual([]);
    });

    it('names a catalog tool without its version, and pins the version in the run', async () => {
      resolvedItems = { tools: [WEB_SEARCH], skills: [], denied: [] };

      await dispatch(
        triage({ tools: ['catalog.web-search@1.1.0'] }),
        undefined,
        WIDGETS,
      );

      expect(enabledTools(queued[0])).toEqual(['catalog.web-search']);
      expect(written(queued[0]).catalog).toEqual(['catalog.web-search@1.1.0']);
      expect(queued[0]?.refusal).toBeNull();
    });

    it('lays a catalog skill in its own folder and enables the tools it uses', async () => {
      resolvedItems = {
        tools: [WEB_SEARCH],
        skills: [
          {
            id: 'catalog.research@1.0.0',
            description: 'Research on the web.',
            files: [{ path: 'SKILL.md', text: '---\nname: research\n---\n' }],
            tools: [WEB_SEARCH.id],
          },
        ],
        denied: [],
      };

      await dispatch(
        triage({ skills: [SkillKey.of('catalog.research@1.0.0')] }),
      );

      expect(written(queued[0]).skills?.map((each) => each.path)).toContain(
        '.claude/skills/spotlight-catalog-research/SKILL.md',
      );
      expect(enabledTools(queued[0])).toEqual(['catalog.web-search']);
    });

    it('fails the run, saying why, rather than running without it, when the catalog no longer has the item', async () => {
      resolvedItems = {
        tools: [],
        skills: [],
        denied: [
          {
            id: WEB_SEARCH.id,
            reason: 'unknown',
            because: 'Catalog has no item catalog.web-search@1.1.0.',
          },
        ],
      };

      await dispatch(
        triage({ tools: ['catalog.web-search@1.1.0'] }),
        undefined,
        WIDGETS,
      );

      expect(refusedAs(queued[0])).toEqual([
        'Catalog has no item catalog.web-search@1.1.0. Remove it from the station, or name a version that the catalog has.',
      ]);
    });
  });

  describe('why it refuses a run that the catalog denies an item to', () => {
    it.each(['unknown', 'wrong-kind'] as const)(
      'says why the catalog denies it as %s, in words without a code',
      async (reason) => {
        resolvedItems = {
          tools: [],
          skills: [],
          denied: [{ id: WEB_SEARCH.id, reason, because: 'denied here' }],
        };

        await dispatch(
          triage({ tools: ['catalog.web-search@1.1.0'] }),
          undefined,
          WIDGETS,
        );

        expect(refusedAs(queued[0])).toEqual([
          expect.stringMatching(/^denied here\. \w/) as unknown,
        ]);
      },
    );

    it('names every refusal, each by its own reason', async () => {
      resolvedItems = {
        tools: [],
        skills: [],
        denied: [
          {
            id: WEB_SEARCH.id,
            reason: 'wrong-kind',
            because: 'wrong kind here',
          },
          {
            id: 'catalog.research@9.0.0',
            reason: 'unknown',
            because: 'unknown here',
          },
        ],
      };

      await dispatch(
        triage({
          tools: ['catalog.web-search@1.1.0'],
          skills: [SkillKey.of('catalog.research@9.0.0')],
        }),
        undefined,
        WIDGETS,
      );

      expect(refusedAs(queued[0])).toEqual([
        expect.stringMatching(/^wrong kind here\. Move it to/) as unknown,
        expect.stringMatching(/^unknown here\. Remove it/) as unknown,
      ]);
    });
  });

  describe('the codebases a run works in', () => {
    it('names each of the line’s repositories through Spotlight, never GitHub', async () => {
      const station = stations[1];

      await dispatch(station, undefined, ['acme/widgets']);

      expect(written(queued[0]).checkouts).toEqual([
        {
          remote: 'spotlight:repository',
          repository: 'acme/widgets',
          path: 'widgets',
          branch: 'fix/fix-the-queue-task_1',
        },
      ]);
    });

    it('checks out every repository the line works, side by side', async () => {
      const station = stations[1];

      await dispatch(station, undefined, ['acme/api', 'acme/web']);

      expect(written(queued[0]).checkouts).toEqual([
        {
          remote: 'spotlight:repository',
          repository: 'acme/api',
          path: 'api',
          branch: 'fix/fix-the-queue-task_1',
        },
        {
          remote: 'spotlight:repository',
          repository: 'acme/web',
          path: 'web',
          branch: 'fix/fix-the-queue-task_1',
        },
      ]);
    });

    it('checks out only the pull request a task reviews, at its head, on no branch of its own', async () => {
      const station = stations[1];

      await dispatch(
        station,
        task(station.id.value).reviews(
          PullRequestUrl.of('https://github.com/acme/api/pull/42'),
          { outside: false },
          lineWith(),
          new Date(0),
        ),
        ['acme/widgets', 'acme/web'],
      );

      expect(written(queued[0]).checkouts).toEqual([
        {
          remote: 'spotlight:repository',
          repository: 'acme/api',
          path: 'api',
          ref: 'refs/pull/42/head',
          diffOf: 'commits',
        },
      ]);
    });

    it('records each repository it checks out by its owner and name, as the line spells it, whether it works on the task or reviews a pull request', async () => {
      const station = stations[1];

      await dispatch(station, undefined, ['acme/api', 'acme/web']);
      await dispatch(
        station,
        task(station.id.value).reviews(
          PullRequestUrl.of('https://github.com/ACME/Api/pull/42'),
          { outside: false },
          lineWith(),
          new Date(0),
        ),
        ['acme/api', 'acme/web'],
      );

      expect(
        ordered.map((each) => each.repositories.map((one) => one.value)),
      ).toEqual([['acme/api', 'acme/web'], ['acme/api']]);
    });

    it('makes each checkout ready as its repository says', async () => {
      await dispatch(stations[1], undefined, [
        repositoryOf(Repository.of('acme/api'), {
          setup: 'npm ci',
        }),
        'acme/web',
      ]);

      expect(written(queued[0]).checkouts).toEqual([
        {
          remote: 'spotlight:repository',
          repository: 'acme/api',
          path: 'api',
          branch: 'fix/fix-the-queue-task_1',
          setup: 'npm ci',
        },
        {
          remote: 'spotlight:repository',
          repository: 'acme/web',
          path: 'web',
          branch: 'fix/fix-the-queue-task_1',
        },
      ]);
    });

    it('records the station’s check on the run its change stack is generated from, so later edits to the station leave it be', async () => {
      const checking = (diffs: boolean) =>
        stationOf({
          id: StationId.of('station_2'),
          key: StationKey.of('triage'),
          name: StationName.of('Triage'),
          position: 1,
          color: '#a3a8b0',
          harness: DEV.id,
          routes: routesOf({ stations: [StationId.of('station_3')] }),
          kind: 'work',
          diffs,
          check: 'npm test',
        });

      await dispatch(checking(true));
      await dispatch(checking(false));

      expect(written(queued[0]).check).toBe('npm test');
      expect(written(queued[1]).check).toBeUndefined();
    });

    it('places the run in the image the line’s repositories name', async () => {
      await dispatch(stations[1], undefined, [
        repositoryOf(Repository.of('acme/api'), {
          image: RunnerImage.of('ghcr.io/acme/api:1'),
        }),
      ]);

      expect(queued[0]?.placement.image).toBe('ghcr.io/acme/api:1');
      expect(queued[0]?.placement.labelGroups).toEqual([]);
    });

    it('requests no checkout where the line works no repository', async () => {
      await dispatch(stations[1]);

      expect(written(queued[0]).checkouts).toEqual([]);
    });

    it('fails the run, saying why, rather than running it on an empty workspace, where the line works no repository', async () => {
      const id = await dispatch(stations[1]);

      expect(id).not.toBeNull();
      expect(refusedAs(queued[0])).toEqual([
        'The Default line has no repository yet. Add one in your team’s Terraform, as a `repository` block on the line’s `spotlight_line`. If the team has no configuration as code yet, start with “Set up configuration as code” on the setup checklist.',
      ]);
    });

    it('fails the run, saying how to connect GitHub, where the workspace has no GitHub to check its repositories out through', async () => {
      connected = false;

      await dispatch(stations[1], undefined, [
        repositoryOf(Repository.of('acme/api')),
      ]);

      expect(refusedAs(queued[0])).toEqual([
        'Spotlight can’t check out acme/api, because this workspace hasn’t connected GitHub. Choose **Connect GitHub** on the team’s Integrations settings and install the GitHub App on the repository.',
      ]);
    });

    it('asks for no GitHub where the run checks nothing out', async () => {
      connected = false;

      await dispatch(stations[1]);

      expect(refusedAs(queued[0])).not.toContainEqual(
        expect.stringContaining('connected GitHub'),
      );
    });

    it('runs a review of a pull request on a line that works no repository, as it checks out the pull request', async () => {
      const station = stations[1];

      await dispatch(
        station,
        task(station.id.value).reviews(
          PullRequestUrl.of('https://github.com/acme/api/pull/42'),
          { outside: false },
          lineWith(),
          new Date(0),
        ),
      );

      expect(refusedAs(queued[0])).toEqual([]);
    });
  });

  describe('the harness profile a station names', () => {
    const careful: HarnessProfileShape = {
      key: 'careful',
      rules: [],
      mcpServers: [],
      native: {},
      secrets: [],
      sandboxEnv: [],
    };

    const naming = (profile: string) =>
      stationOf({
        id: StationId.of('station_2'),
        key: StationKey.of('triage'),
        name: StationName.of('Triage'),
        position: 1,
        color: '#a3a8b0',
        harness: DEV.id,
        profile: ProfileKey.of(profile),
        routes: routesOf({ stations: [StationId.of('station_3')] }),
      });

    beforeEach(() => {
      teamProfiles = { careful };
    });

    it('sets the harness up as the profile says, asking through Spotlight', async () => {
      await dispatch(naming('careful'));

      expect(written(queued[0]).harnessSetup).toEqual({
        files: [{ path: 'dev/settings.json', text: 'careful' }],
        mcpServers: [],
        askKinds: ['execute'],
      });
    });

    it('hands an MCP server the env its ready profile gives it, and the run the secrets egress injects', async () => {
      teamProfiles = {
        careful,
        linear: {
          key: 'linear',
          rules: [],
          mcpServers: [
            {
              name: 'linear',
              command: 'npx',
              args: [],
              env: { LINEAR_API_KEY: 'secret.LINEAR_API_KEY' },
            },
          ],
          native: {},
          secrets: [],
          sandboxEnv: [],
        },
      };
      readyAs = {
        mcpServers: [
          {
            name: 'linear',
            command: 'npx',
            args: [],
            env: { LINEAR_API_KEY: 'spotlight-egress:LINEAR_API_KEY' },
          },
        ],
        injectedSecrets: [SecretName.of('LINEAR_API_KEY')],
      };

      await dispatch(naming('linear'));

      const spec = written(queued[0]);
      expect(spec.harnessSetup?.mcpServers.map((each) => each.env)).toEqual([
        [{ name: 'LINEAR_API_KEY', value: 'spotlight-egress:LINEAR_API_KEY' }],
      ]);
      expect(spec.injectedSecrets).toEqual(['LINEAR_API_KEY']);
    });

    it('fails the run, saying why, where a secret it injects has no value yet', async () => {
      teamProfiles = {
        careful,
        linear: {
          key: 'linear',
          rules: [],
          mcpServers: [],
          native: {},
          secrets: [],
          sandboxEnv: [],
        },
      };
      readyAs = { injectedSecrets: [SecretName.of('LINEAR_API_KEY')] };
      awaitingValue = ['LINEAR_API_KEY'];

      const id = await dispatch(naming('linear'), undefined, WIDGETS);

      expect(id).not.toBeNull();
      expect(refusedAs(queued[0])).toEqual([
        'Secret LINEAR_API_KEY has no value yet. Set it on the Secrets settings page, with `spotlight secret set LINEAR_API_KEY`, or with `value_wo` and `value_wo_version` in Terraform.',
      ]);
    });

    describe('the secrets it puts in the sandbox', () => {
      beforeEach(() => {
        teamProfiles = {
          careful,
          app: {
            ...careful,
            key: 'app',
            sandboxEnv: [
              {
                variable: 'GITHUB_APP_PRIVATE_KEY',
                secret: SecretName.of('DEV_GITHUB_APP_KEY'),
              },
            ],
          },
        };
      });

      it('names each variable and its secret in the run spec and the briefing', async () => {
        await dispatch(naming('app'), undefined, WIDGETS);

        const spec = written(queued[0]);
        expect(spec.sandboxEnv).toEqual([
          { variable: 'GITHUB_APP_PRIVATE_KEY', secret: 'DEV_GITHUB_APP_KEY' },
        ]);
        expect(spec.briefing).toContain('## Secrets in your environment');
        expect(spec.briefing).toContain(
          '- `GITHUB_APP_PRIVATE_KEY`: secret `DEV_GITHUB_APP_KEY`',
        );
        expect(refusedAs(queued[0])).toEqual([]);
      });

      it('fails the run, saying why, where the secret does not allow its value in a sandbox', async () => {
        sandboxNotAllowed = ['DEV_GITHUB_APP_KEY'];

        await dispatch(naming('app'), undefined, WIDGETS);

        expect(refusedAs(queued[0])).toEqual([
          'Secret DEV_GITHUB_APP_KEY does not allow its value in a sandbox. Set `sandbox = "env"` on the secret.',
        ]);
      });

      it('fails the run, saying why, where the secret has no value yet', async () => {
        awaitingValue = ['DEV_GITHUB_APP_KEY'];

        await dispatch(naming('app'), undefined, WIDGETS);

        expect(refusedAs(queued[0])).toEqual([
          'Secret DEV_GITHUB_APP_KEY has no value yet. Set it on the Secrets settings page, with `spotlight secret set DEV_GITHUB_APP_KEY`, or with `value_wo` and `value_wo_version` in Terraform.',
        ]);
      });
    });

    it('fails the run, saying why, where the team has no such profile', async () => {
      const id = await dispatch(naming('reckless'), undefined, WIDGETS);

      expect(id).not.toBeNull();
      expect(refusedAs(queued[0])).toEqual([
        'The station uses harness profile reckless, which this team does not have. Add a `spotlight_harness_profile` with that key to the team’s Terraform, or change the station’s `profile`.',
      ]);
      expect(written(queued[0]).harnessSetup).toBeUndefined();
    });

    it('sets nothing up for a station that names no profile', async () => {
      await dispatch(stations[1]);

      expect(written(queued[0]).harnessSetup).toBeUndefined();
      expect(written(queued[0]).injectedSecrets).toBeUndefined();
      expect(written(queued[0]).sandboxEnv).toBeUndefined();
      expect(written(queued[0]).briefing).not.toContain(
        'Secrets in your environment',
      );
      expect(queued[0]?.placement).toEqual({
        labelGroups: [],
        image: null,
        workingCopies: { kind: 'spotlight' },
        storeFollows: 'line',
      });
    });
  });

  it('queues a run for the harness the station is worked by', async () => {
    const id = await dispatch(stations[1]);

    expect(id?.value).toBe('run_1');
    expect(queued).toHaveLength(1);
    expect(queued[0]?.harness).toBe(DEV.id.value);
  });

  it('hands the run what its station enables', async () => {
    await dispatch(triage({ tools: ['pull-request'] }));

    expect(enabledTools(queued[0])).toEqual(['pull-request']);
  });

  it('hands a task the agent commands its description has the agent run, for the runner to check it has them', async () => {
    const filed = Task.add({
      line: lineWith(),
      at: StationId.of('station_2'),
      title: TaskTitle.of('Stop bare 404s'),
      rank: TaskRank.of('i'),
      createdBy: UserId.of('user_1'),
      now: NOW,
      newId: () => 'task_1',
      filedByMaintenance: true,
      agentCommands: [AgentCommand.of('maintenance check')],
    });

    await dispatch(stations[1], filed);

    expect(written(queued[0]).agentCommands).toEqual(['maintenance check']);
  });

  it('hands any other task no agent commands to check', async () => {
    await dispatch(stations[1]);

    expect(written(queued[0]).agentCommands).toBeUndefined();
  });

  it('hands a station with no tools none', async () => {
    await dispatch(stations[1]);

    expect(enabledTools(queued[0])).toEqual([]);
  });

  it('queues nothing for a station nothing works', async () => {
    expect(await dispatch(stations[0])).toBeNull();
    expect(queued).toHaveLength(0);
  });

  it('queues nothing for a harness it no longer knows', async () => {
    const station = at('station_2', 'Triage', 1, HarnessId.of('long-gone'), [
      'station_3',
    ]);

    expect(await dispatch(station)).toBeNull();
    expect(queued).toHaveLength(0);
  });

  it('gives a run the priority of the station it serves', async () => {
    await dispatch(stations[2]);

    expect(queued[0]?.priority).toBe(2);
  });

  it('tells the runner what the agent may hand over to', async () => {
    await dispatch(stations[1]);

    expect(written(queued[0])).toMatchObject({
      handover: { options: ['spec', 'review'] },
    });
  });

  it('lets the agent hand over on a person’s turn only to resume the line', async () => {
    const leon = UserId.of('user_1');
    const station = stations[1];
    const line = lineWith(station);
    const taken = task(station.id.value).heldOnMessage(
      null,
      {
        id: HoldId.of('hold_1'),
        members: TeamMembers.of([leon]),
        line,
        currentRunStarted: true,
        at: NOW,
      },
      {
        line,
        body: TaskNoteBody.of('Use a bounded queue.'),
        at: NOW,
        voice: Voice.person(leon),
      },
      station.id,
      { person: leon, team: MEMBER, actors: everybodyActs },
    );

    await dispatch(station, taken);

    expect(written(queued[0]).handover).toEqual({
      options: [],
      resumeOptions: ['triage', 'spec', 'done'],
      noteLimit: 0,
    });
  });

  it('does not offer a station nothing runs at', async () => {
    await dispatch(stations[1]);

    expect(written(queued[0])).toMatchObject({
      handover: { options: expect.not.arrayContaining(['backlog']) as unknown },
    });
  });

  it('does not let the agent hand the task to its own station', async () => {
    await dispatch(stations[1]);

    const spec = written(queued[0]);

    expect(spec.handover.options).not.toContain('triage');
  });

  it('runs the harness the way the harness has to be started', async () => {
    await dispatch(stations[1]);

    const spec = written(queued[0]);

    expect(spec.command.executable).toBe(DEV_EXECUTABLE);
    expect(spec.command.args).toEqual([...DEV_ARGS]);
  });

  it('briefs the agent in the same words that it sends the runner', async () => {
    await dispatch(stations[1]);

    const spec = written(queued[0]);

    for (const option of spec.handover.options) {
      expect(spec.briefing).toContain(`"${option}"`);
    }
  });

  it('records on the run the task exactly as it was briefed', async () => {
    const station = stations[1];
    const dispatched = task(station.id.value, 'Drain the queue');

    await dispatch(station, dispatched);

    const run = firstOf(queued);

    expect(
      ordered[0]?.briefedTask?.equals(dispatched.briefedOn(lineWith(station))),
    ).toBe(true);
    expect(ordered[0]?.briefedTask?.title).toBe('Drain the queue');
    expect(written(run).briefing).toContain('## Drain the queue');
  });

  it('briefs a station that may propose tasks with the lines of the team and the id of its task', async () => {
    await dispatch(triage({ tools: ['propose-task'] }));

    const { briefing } = written(queued[0]);
    expect(briefing).toContain('## Proposing tasks');
    expect(briefing).toContain('The id of this task is `task_1`.');
    expect(briefing).toContain('### Default (`default`)');
    expect(briefing).toContain('- `spec` — Spec');
  });

  it('says nothing of proposing tasks to a station that may not', async () => {
    await dispatch(stations[1]);

    expect(written(queued[0]).briefing).not.toContain('## Proposing tasks');
  });

  it('tells the run that GitHub refuses a workflow change when the App may not change workflows', async () => {
    granted = { workflows: false };

    await dispatch(stations[1]);

    const { briefing } = written(queued[0]);
    expect(briefing).toContain('## Workflow files');
    expect(briefing).toContain(
      'The GitHub App may not change workflows, so GitHub refuses a push with a commit that adds, changes or deletes a file under `.github/workflows/`.',
    );
  });

  it('says nothing about workflow files when the App may change workflows, or GitHub would not say', async () => {
    granted = { workflows: true };
    await dispatch(stations[1]);
    granted = null;
    await dispatch(stations[1]);

    expect(written(queued[0]).briefing).not.toContain('## Workflow files');
    expect(written(queued[1]).briefing).not.toContain('## Workflow files');
  });

  it('requests the runner to say where the run started', async () => {
    await dispatch(stations[1]);

    expect(written(queued[0]).startingPoint).toBe(true);
  });

  describe('carrying on where the last run stopped', () => {
    const resumeOf = (at: number) => {
      const run = itemAt(queued, at);
      if (!run) {
        throw new Error(`nothing was queued at ${at}`);
      }
      return run.workingCopy?.key;
    };

    const taskAt = (station: Station) =>
      Task.rehydrate({
        ...Task.rehydrate({
          ...task(station.id.value),
          currentRunId: RunId.of('run_earlier'),
        }).recordSession(
          RunId.of('run_earlier'),
          HarnessSession.of('session_1'),
          RunnerId.of('runner_1'),
        ),
        currentRunId: null,
      });

    it('gives the task the same workspace run after run', async () => {
      const station = stations[1];

      await dispatch(station);
      await dispatch(station, taskAt(station));

      expect(resumeOf(0)).toBe('work/task-task_1');
      expect(resumeOf(1)).toBe(resumeOf(0));
    });

    it('gives it the same one at the next station', async () => {
      await dispatch(stations[1]);
      await dispatch(stations[2]);

      expect(resumeOf(0)).toBe('work/task-task_1');
      expect(resumeOf(1)).toBe(resumeOf(0));
    });

    it('names every skill home and harness setting, so what an earlier station left is cleared', async () => {
      await dispatch(stations[1]);

      expect(written(queued[0]).skillHomes).toEqual([
        '.claude/skills',
        '.spotlight/skills',
      ]);
      expect(written(queued[0]).settingFiles).toEqual([
        'claude/settings.json',
        'codex/config.toml',
      ]);
    });

    it('requests the conversation the task was last worked in', async () => {
      const station = stations[1];

      await dispatch(station, taskAt(station));

      expect(written(queued[0]).resume.sessionId).toBe('session_1');
    });

    it('requests no conversation when there is nothing to resume', async () => {
      const station = stations[1];

      await dispatch(station);

      expect(written(queued[0]).resume.sessionId).toBeUndefined();
    });
  });
});

describe('DispatchTask, the skills a station enables for a run', () => {
  const laid = () => (written(queued[0]).skills ?? []).map((each) => each.path);

  beforeEach(() => {
    queued = [];
    skillsHome = { directory: '.claude/skills', readByHarness: true };
    readySkills = [];
  });

  it('lays the handover skill where the harness reads skills, and lists none', async () => {
    await dispatch(stations[1]);

    expect(laid()).toEqual(['.claude/skills/spotlight-handover/SKILL.md']);
    expect(written(queued[0]).skills?.[0]?.text).toContain(
      'name: spotlight-handover',
    );
    expect(written(queued[0]).briefing).not.toContain('## Skills');
  });

  it('lays a tool’s skill only for a station that enables the tool', async () => {
    await dispatch(triage({ tools: ['pull-request'] }));

    expect(laid()).toEqual([
      '.claude/skills/spotlight-handover/SKILL.md',
      '.claude/skills/spotlight-pull-request/SKILL.md',
    ]);
  });

  it('lays the skill of finding and calling tools, and briefs where they come from, where an integration’s tool is described', async () => {
    providedTools = [
      DeclaredTool.of({
        readOnly: false,
        tool: Tool.of('linear.comment'),
        description: 'Comment on the issue.',
        providedBy: 'Linear',
      }),
    ];

    await dispatch(triage({ tools: ['linear.comment'] }));
    providedTools = [];

    expect(laid()).toEqual([
      '.claude/skills/spotlight-handover/SKILL.md',
      '.claude/skills/spotlight-tools/SKILL.md',
    ]);
    expect(written(queued[0]).briefing).toContain(
      'Your station enables tools from Linear (1).',
    );
  });

  it('lays no skill of finding tools where nothing describes the integration’s tool', async () => {
    providedTools = [];

    await dispatch(triage({ tools: ['linear.missing'] }));

    expect(laid()).toEqual(['.claude/skills/spotlight-handover/SKILL.md']);
    expect(written(queued[0]).briefing).not.toContain('## Tools');
  });

  it('lists the skills in the briefing where the harness does not read them', async () => {
    skillsHome = { directory: '.spotlight/skills', readByHarness: false };

    await dispatch(stations[1]);

    expect(laid()).toEqual(['.spotlight/skills/spotlight-handover/SKILL.md']);
    expect(written(queued[0]).briefing).toContain(
      '- `.spotlight/skills/spotlight-handover/SKILL.md` — Passing a task on.',
    );
  });
});

describe('DispatchTask, the team’s own skills', () => {
  const laid = () => (written(queued[0]).skills ?? []).map((each) => each.path);
  const OURS = SkillKey.of('our-migrations');

  beforeEach(() => {
    queued = [];
    skillsHome = { directory: '.claude/skills', readByHarness: true };
    providedTools = [];
    providedRequested = [];
    readySkills = [
      {
        skill: {
          key: OURS.value,
          description: 'Writing a migration here.',
          tools: [],
        },
        files: [
          { path: 'SKILL.md', text: '---\nname: our-migrations\n---\n' },
          { path: 'examples/add-column.md', text: 'Add it.' },
        ],
      },
    ];
  });

  it('lays each one a station names, whole, after Spotlight’s', async () => {
    await dispatch(triage({ skills: [OURS] }));

    expect(laid()).toEqual([
      '.claude/skills/spotlight-handover/SKILL.md',
      '.claude/skills/our-migrations/SKILL.md',
      '.claude/skills/our-migrations/examples/add-column.md',
    ]);
  });

  it('enables the tools that a skill it lays uses, and the skill of each of Spotlight’s', async () => {
    readySkills = [
      {
        skill: {
          key: OURS.value,
          description: 'Writing a migration here.',
          tools: ['grafana.search', 'pull-request'],
        },
        files: [{ path: 'SKILL.md', text: `---\nname: ${OURS.value}\n---\n` }],
      },
    ];
    providedTools = [
      DeclaredTool.of({
        readOnly: false,
        tool: Tool.of('grafana.search'),
        description: 'Search the dashboards.',
      }),
    ];

    await dispatch(triage({ skills: [OURS] }));

    expect(enabledTools(queued[0])).toEqual(['grafana.search', 'pull-request']);
    expect(
      (written(queued[0]).manifest ?? []).map((each) => each.name),
    ).toEqual(['grafana.search', 'pull-request']);
    expect(laid()).toEqual([
      '.claude/skills/spotlight-handover/SKILL.md',
      '.claude/skills/spotlight-pull-request/SKILL.md',
      '.claude/skills/our-migrations/SKILL.md',
      '.claude/skills/spotlight-tools/SKILL.md',
    ]);
  });

  it('leaves out one the team no longer has', async () => {
    readySkills = [];

    await dispatch(triage({ skills: [OURS] }));

    expect(laid()).toEqual(['.claude/skills/spotlight-handover/SKILL.md']);
  });
});

describe('DispatchTask, the tools a run is told about', () => {
  const manifest = () => written(queued[0]).manifest ?? [];

  beforeEach(() => {
    queued = [];
    ordered = [];
    providedTools = [];
    providedRequested = [];
  });

  it('describes Spotlight’s own tools, and what they take, without reading the team’s', async () => {
    await dispatch(triage({ tools: ['pull-request'] }));

    expect(manifest().map((each) => each.name)).toEqual(['pull-request']);
    expect(manifest()[0]?.inputs.map((each) => each.name)).toEqual([
      'title',
      'body',
      'repository',
      'rest',
    ]);
    expect(providedRequested).toEqual(['pull-request']);
  });

  it('describes a tool a team’s integration offers, where the station names it', async () => {
    providedTools = [
      DeclaredTool.of({
        readOnly: false,
        tool: Tool.of('linear.comment'),
        description: 'Comment on the issue.',
        inputs: [
          {
            name: 'body',
            schema: InputSchema.ofType('string'),
            description: null,
            required: true,
            defaulted: false,
            stdin: true,
          },
        ],
      }),
      DeclaredTool.of({
        readOnly: false,
        tool: Tool.of('linear.close'),
        description: 'Close the issue.',
      }),
    ];

    await dispatch(triage({ tools: ['pull-request', 'linear.comment'] }));

    expect(manifest().map((each) => each.name)).toEqual([
      'pull-request',
      'linear.comment',
    ]);
    expect(manifest()[1]).toEqual({
      name: 'linear.comment',
      description: 'Comment on the issue.',
      inputs: [
        {
          name: 'body',
          schema: { type: 'string' },
          required: true,
          defaulted: false,
          stdin: true,
        },
      ],
      approval: null,
    });
  });

  it('leaves out a tool nothing describes', async () => {
    await dispatch(triage({ tools: ['linear.missing'] }));

    expect(manifest()).toEqual([]);
    expect(enabledTools(queued[0])).toEqual([]);
  });

  describe('a tool its integration enables on a mark', () => {
    const issue = DeclaredTool.of({
      readOnly: false,
      tool: Tool.of('sentry.get-issue'),
      description: 'Read a Sentry issue.',
      providedBy: 'Sentry',
    });

    beforeEach(() => {
      toolsOnMarks = { 'sentry.issue': ['sentry.get-issue'] };
      providedTools = [issue];
    });

    afterEach(() => {
      toolsOnMarks = {};
    });

    it('is described to a run on a task with the mark, though the station does not name it', async () => {
      const station = triage({ tools: ['pull-request'] });

      await dispatch(
        station,
        task(station.id.value).markedBy(Mark.of('sentry.issue', '4507'), NOW),
      );

      expect(providedRequested).toEqual(['pull-request', 'sentry.get-issue']);
      expect(manifest().map((each) => each.name)).toEqual([
        'pull-request',
        'sentry.get-issue',
      ]);
      expect(written(queued[0]).briefing).toContain('Sentry (1)');
      expect(ordered[0]?.toolsOnMarks.map((each) => each.value)).toEqual([
        'sentry.get-issue',
      ]);
    });

    it('is described once where the station also names it', async () => {
      const station = triage({ tools: ['sentry.get-issue'] });

      await dispatch(
        station,
        task(station.id.value).markedBy(Mark.of('sentry.issue', '4507'), NOW),
      );

      expect(manifest().map((each) => each.name)).toEqual(['sentry.get-issue']);
      expect(ordered[0]?.toolsOnMarks).toEqual([]);
    });

    it('is not described to a run on a task without the mark', async () => {
      await dispatch(triage({ tools: ['pull-request'] }));

      expect(manifest().map((each) => each.name)).toEqual(['pull-request']);
    });
  });

  describe('what the team has learned', () => {
    it('briefs the run with the memories that apply to its place, and records them on it', async () => {
      const station = stations[1];
      remembered = {
        briefed: [
          {
            id: 'memory_1',
            key: 'memory-12',
            body: 'Name branches after the ticket.',
          },
        ],
        omitted: [{ id: 'memory_2', key: 'memory-13' }],
        folder: {
          path: '.spotlight/memory',
          guide: '',
        },
      };
      touchedOnTask = [
        { repository: Repository.of('acme/api'), path: 'src/uploads.ts' },
      ];

      await dispatch(station, undefined, [
        partial<RepositorySpec>({ repository: Repository.of('acme/api') }),
      ]);

      const place = itemAt(briefedAt, briefedAt.length - 1);
      expect(place?.stationId).toBe(station.id.value);
      expect(place?.lineId).toBeTruthy();
      expect(place?.repositories.map((each) => each.value)).toContain(
        'acme/api',
      );
      expect(await place?.touched()).toEqual(touchedOnTask);
      const run = itemAt(queued, queued.length - 1);
      expect(ordered.slice(-1)[0]?.briefedMemories.value).toEqual({
        briefed: [{ id: 'memory_1', key: 'memory-12' }],
        omitted: [{ id: 'memory_2', key: 'memory-13' }],
      });
      expect(run?.spec.briefing).not.toContain('memory-13');
      expect(run?.spec.briefing).toContain(
        '- **memory-12**: Name branches after the ticket.',
      );
    });

    it('still runs, told nothing remembered, when memory cannot be read', async () => {
      const station = stations[1];
      memoryFails = true;

      await dispatch(station);

      memoryFails = false;
      const run = itemAt(queued, queued.length - 1);
      expect(ordered.slice(-1)[0]?.briefedMemories.value).toEqual({
        briefed: [],
        omitted: [],
      });
      expect(run?.spec.briefing).not.toContain('What the team has learned');
    });
  });

  describe('the station config a run records', () => {
    const triageAt = stations[1];

    const configOf = async (
      station: Station,
      title?: string,
      repositories?: readonly RepositoryInput[],
    ) => {
      queued = [];
      ordered = [];
      await dispatch(station, task(station.id.value, title), repositories);
      const config = ordered[0]?.configuredAs;

      if (!config) {
        throw new Error('the run recorded no station config');
      }

      return config;
    };

    it('records the resolved values the run was configured with', async () => {
      const config = await configOf(
        stationWith(triageAt, {
          agentPrompt: 'Triage carefully.',
          effort: Effort.of('high'),
        }),
        undefined,
        [
          repositoryOf(Repository.of('acme/api'), {
            setup: 'npm ci',
          }),
        ],
      );

      expect(config.parts).toMatchObject({
        prompt: 'Triage carefully.',
        harness: 'dev',
        effort: 'high',
        repositories: [{ name: 'api', setup: 'npm ci' }],
        skills: [],
      });
      expect(config.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    });

    it('records the memory files that stand at the station, by key and digest', async () => {
      standing = [{ key: 'triage/known-flake', digest: 'a'.repeat(64) }];

      const config = await configOf(triageAt);

      expect(standingAsked).toContain(triageAt.id.value);
      expect(config.parts.memoryFiles).toEqual([
        { key: 'triage/known-flake', digest: 'a'.repeat(64) },
      ]);
    });

    it('gives two runs of an unchanged station the same fingerprint, whatever their tasks say', async () => {
      const first = await configOf(triageAt, 'Fix the queue');
      const second = await configOf(triageAt, 'Rename the widget');

      expect(second.fingerprint).toBe(first.fingerprint);
    });

    it('gives a new fingerprint when any part of the station changes', async () => {
      const before = await configOf(triageAt);
      const changed = [
        await configOf(stationWith(triageAt, { agentPrompt: 'Be brief.' })),
        await configOf(stationWith(triageAt, { effort: Effort.of('xhigh') })),
        await configOf(triage({ tools: ['pull-request'] })),
        await configOf(triageAt, undefined, [
          repositoryOf(Repository.of('acme/api'), {
            setup: 'make deps',
          }),
        ]),
      ];

      expect(new Set(changed.map((each) => each.fingerprint)).size).toBe(4);
      expect(changed.map((each) => each.fingerprint)).not.toContain(
        before.fingerprint,
      );
    });

    it('keeps a hash of each MCP server env value, never the value', async () => {
      teamProfiles = {
        tokened: {
          key: 'tokened',
          rules: [],
          mcpServers: [
            {
              name: 'tracker',
              command: 'npx',
              args: [],
              env: { TRACKER_TOKEN: 'plain-token-value' },
            },
          ],
          native: {},
          secrets: [],
          sandboxEnv: [],
        },
      };

      const config = await configOf(
        stationOf({
          id: StationId.of('station_2'),
          key: StationKey.of('triage'),
          name: StationName.of('Triage'),
          position: 1,
          color: '#a3a8b0',
          harness: DEV.id,
          profile: ProfileKey.of('tokened'),
          routes: routesOf({ stations: [StationId.of('station_3')] }),
        }),
      );

      expect(JSON.stringify(config.parts)).not.toContain('plain-token-value');
      expect(config.parts.profile?.key).toBe('tokened');
    });

    it('says what changed between two configs', async () => {
      const before = await configOf(
        stationWith(triageAt, { effort: Effort.of('high') }),
      );
      const after = await configOf(
        stationWith(triageAt, {
          effort: Effort.of('xhigh'),
          agentPrompt: 'Be brief.',
        }),
      );

      expect(after.changesFrom(before)).toEqual([
        {
          part: 'prompt',
          name: null,
          kind: 'added',
          was: null,
          now: 'Be brief.',
        },
        {
          part: 'effort',
          name: null,
          kind: 'changed',
          was: 'high',
          now: 'xhigh',
        },
      ]);
    });
  });
});
