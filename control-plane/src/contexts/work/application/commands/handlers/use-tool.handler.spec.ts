import type {
  CatalogDenial,
  CatalogDenialReason,
} from '@catalog/application/contracts/catalog.contract';
import type {
  RunPolicyContract,
  RunRequesterContract,
} from '@runs/application/contracts/run-order.contract';
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import type { Effect } from '@shared-kernel/application/ports/effects.port';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { UseToolHandler } from '@work/application/commands/handlers/use-tool.handler';
import { UseToolCommand } from '@work/application/commands/use-tool.command';
import { toolManifestOf } from '@work/application/mappers/tool-manifest.mapper';
import type { ConnectionMissingDto } from '@work/application/ports/integration-tool-calls.port';
import type {
  ResolvedTool,
  TaskToolContext,
  ToolContext,
  ToolReconciliation,
} from '@work/application/ports/integration-tools.port';
import type {
  BeforeHookEvent,
  HookDecision,
  LifecycleHooksPort,
  ToolUsedHookEvent,
} from '@work/application/ports/lifecycle-hooks.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import {
  leasedRun,
  runLeasesOver,
} from '@work/application/ports/runs.fake-spec';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import { BuiltInTools } from '@work/application/services/built-in-tools.service';
import { ChatToolExtensions } from '@work/application/services/chat-tool-extensions.service';
import type { IntegrationToolResolver } from '@work/application/services/integration-tools.service';
import { RunCatalog } from '@work/application/services/run-catalog.service';
import { RunEffectScopes } from '@work/application/services/run-effect-scopes';
import {
  aChatDispatch,
  aTrialDispatch,
  aTaskDispatch,
  dispatchesOf,
  runWorksOver,
} from '@work/application/services/run-works.fake-spec';
import { ToolSources } from '@work/application/services/tool-sources.service';
import { ToolUsedHooks } from '@work/application/services/tool-used-hooks.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { ToolUsed } from '@work/domain/events/tool-used.event';
import { LeaseLostError } from '@work/domain/exceptions/lease-lost.error';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { PersonRule } from '@work/domain/services/stricter-rule';
import { UnknownOutcomes } from '@work/domain/services/unknown-outcomes';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import {
  builtInTool,
  CHECKS,
  OPEN_TASKS,
  PROPOSE_TASK,
  PULL_REQUEST,
  REVIEW,
  REVIEW_COMMENT,
  OPEN_PULL_REQUEST,
} from '@work/domain/value-objects/built-in-tools';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { ToolActingAs } from '@work/domain/value-objects/tool-acting-as.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { ToolRule } from '@work/domain/value-objects/tool-rule.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});

const NOW = new Date('2026-09-12T09:00:00.000Z');

const delivery = (workspaceId = 'ws_1', backlogId = 'station_1') =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of(workspaceId),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationOf({
        id: StationId.of(backlogId),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        color: '#a3a8b0',
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of('station_completed'),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 1,
        color: '#a3a8b0',
        kind: 'completed',
      }),
    ],
  });

const added = () =>
  Task.add({
    line: delivery(),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.between(null, null),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  });

const task = () =>
  Task.rehydrate({ ...added(), currentRunId: RunId.of('run_1') });

const chat = () =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_1'),
    harness: HarnessId.of('dev'),
    body: ChatMessageBody.of('Plan the queue.'),
    now: NOW,
    newId: () => 'chat_1',
  }).assignRun(RunId.of('run_1'), NOW);

const NEEDS_APPROVAL = ApprovalNeeded.of(
  'linear.comment',
  'It posts publicly, under the team’s name.',
);

const LINEAR_COMMENT = DeclaredTool.of({
  readOnly: false,
  tool: Tool.of('linear.comment'),
  description: 'Comment on the issue.',
  inputs: [
    {
      name: 'issue',
      schema: InputSchema.ofType('string'),
      description: null,
      required: true,
      defaulted: true,
      stdin: false,
    },
    {
      name: 'body',
      schema: InputSchema.ofType('string'),
      description: null,
      required: true,
      defaulted: false,
      stdin: true,
    },
  ],
  providedBy: 'Linear',
});

const describedAs = (tool: string) => {
  const declared =
    builtInTool(Tool.of(tool))?.declared ??
    (tool === LINEAR_COMMENT.tool.value
      ? LINEAR_COMMENT
      : DeclaredTool.of({
          readOnly: false,
          tool: Tool.of(tool),
          description: `Use ${tool}.`,
        }));

  return toolManifestOf(declared);
};

type Requested = 'task' | 'chat' | 'spec' | 'search' | 'replay';

const REQUESTERS: Readonly<Record<Requested, RunRequesterContract>> = {
  task: WorkRequesters.task(
    TaskId.of('task_1'),
    TaskRevision.of(0),
    TeamId.of('team_1'),
  ),
  chat: WorkRequesters.chat(ChatId.of('chat_1'), TeamId.of('team_1')),
  spec: {
    owner: 'workspace',
    kind: 'spec',
    id: 'run_1',
    token: null,
    team: null,
  },
  search: {
    owner: 'replays',
    kind: 'search',
    id: 'search_1',
    token: '1',
    team: 'team_1',
  },
  replay: {
    owner: 'replays',
    kind: 'replay',
    id: 'replay_1',
    token: '1',
    team: 'team_1',
  },
};

const policyFor = (requested: Requested): RunPolicyContract =>
  requested === 'search' || requested === 'replay'
    ? {
        holdsTurn: false,
        gated: false,
        actsBeyondItself: false,
        asks: 'recorded',
        listed: false,
        exclusive: false,
        waitsOutHolds: false,
      }
    : requested === 'chat'
      ? WorkRequesters.chatPolicy
      : requested === 'task'
        ? WorkRequesters.taskPolicy
        : { ...WorkRequesters.chatPolicy, exclusive: false };

const claimed = (
  enabled: string[] = ['pull-request'],
  over: {
    requested?: Requested;
    catalog?: string[];
  } = {},
): LeasedRunFacts =>
  leasedRun({
    requester: REQUESTERS[over.requested ?? 'task'],
    policy: policyFor(over.requested ?? 'task'),
    manifest: enabled.map((each) => describedAs(each).name),
    pins: over.catalog ?? [],
  });

const LINE = partial<LineMap>({
  id: LineId.of('line_1'),
  teamId: TeamId.of('team_1'),
  stationAt: () => null,
});

const TASK_VIEW: TaskViewDto = {
  taskId: 'task_1',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  title: 'Fix the queue',
  url: 'https://spotlight.test/w/acme/team/team_1/tasks/task_1',
  line: 'delivery',
  station: 'Backlog',
  stationKey: 'backlog',
  marks: {},
  repositories: ['acme/widgets'],
  pullRequests: [],
  runId: 'run_1',
};

interface Hooked {
  readonly before: BeforeHookEvent[];
  readonly after: { event: ToolUsedHookEvent; occurrence: string }[];
  readonly asked: { taskId: string; runId: string | null }[];
}

interface Called {
  readonly tool: string;
  readonly context: ToolContext;
  readonly inputs: ToolInputs;
}

const using = (
  run: LeasedRunFacts = claimed(),
  over: {
    lineAt?: string | null;
    dispatchedAt?: string;
    task?: Task;
    approval?: ApprovalNeeded | null;
    readOnly?: boolean;
    failing?: boolean | 'without-an-answer';
    effectKey?: string;
    effects?: InMemoryEffects;
    openingUnanswered?: boolean;
    reconciliation?: ToolReconciliation;
    changedWhileCalling?: boolean;
    movedOnWhileCalling?: boolean;
    decision?: HookDecision;
    hooksDown?: boolean;
    afterFails?: boolean;
    recordingFails?: boolean;
    movedOnTo?: LeasedRunFacts;
    missing?: ConnectionMissingDto;
    actingAs?: ToolActingAs;
    personRule?: PersonRule;
    denied?: {
      readonly when: 'before' | 'during';
      readonly reason: CatalogDenialReason;
    };
  } = {},
) => {
  const called: Called[] = [];
  const reconciled: Date[] = [];
  const denial = (id: string): CatalogDenial => ({
    id,
    reason: over.denied?.reason ?? 'unknown',
    because: 'denied here',
  });
  const catalog = new RunCatalog({
    resolve: async (named) =>
      over.denied?.when === 'before'
        ? {
            tools: [],
            skills: [],
            denied: named.tools.map(denial),
          }
        : {
            tools: named.tools.map((id) => ({
              id,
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
            })),
            skills: [],
            denied: [],
          },
    call: async (request) => {
      if (over.denied?.when === 'during') {
        return { kind: 'denied', denial: denial(request.id) };
      }

      called.push({
        tool: request.id,
        context: partial<TaskToolContext>({ kind: 'task' }),
        inputs: ToolInputs.of(request.inputs),
      });

      if (over.changedWhileCalling) {
        current = Task.rehydrate({ ...current, version: current.version + 1 });
      }

      return { kind: 'answered', output: 'Three pages.' };
    },
  });
  let current = over.task ?? task();
  const tasks = partial<TaskRepository>({
    find: async () => current,
    save: async (saved: Task) => {
      if (over.changedWhileCalling && saved.version !== current.version) {
        throw new TaskVersionConflictError(saved.id.value);
      }
      current = over.changedWhileCalling
        ? Task.rehydrate({ ...saved, version: saved.version + 1 })
        : saved;
    },
  });
  const linear =
    over.approval || over.readOnly
      ? DeclaredTool.of({
          tool: LINEAR_COMMENT.tool,
          description: LINEAR_COMMENT.description,
          inputs: LINEAR_COMMENT.inputs,
          approval: over.approval ?? null,
          providedBy: LINEAR_COMMENT.providedBy,
          readOnly: over.readOnly ?? false,
        })
      : LINEAR_COMMENT;

  const builtIns = new BuiltInTools(
    [
      {
        tool: PULL_REQUEST,
        call: async (context, inputs) => {
          called.push({ tool: PULL_REQUEST.value, context, inputs });
          if (over.openingUnanswered) {
            throw new UpstreamError(
              'GitHub would not open it',
              'Server Error',
              502,
            );
          }
          return 'https://github.com/acme/widgets/pull/7';
        },
        reconcile: async (_context, _inputs, startedAt) => {
          reconciled.push(startedAt);
          return over.reconciliation ?? { kind: 'unknown' };
        },
      },
      {
        tool: PROPOSE_TASK,
        call: async (context, inputs) => {
          called.push({ tool: PROPOSE_TASK.value, context, inputs });
          return 'Proposed.';
        },
      },
      ...[REVIEW_COMMENT, REVIEW, OPEN_PULL_REQUEST, CHECKS, OPEN_TASKS].map(
        (tool) => ({
          tool,
          call: async () => null,
        }),
      ),
    ],
    new ChatToolExtensions(
      partial<ChatRepository>({
        find: async () => chat(),
      }),
    ),
  );

  const integrationTools: IntegrationToolResolver = {
    resolve: async (tool, context): Promise<ResolvedTool | null> =>
      tool.equals(LINEAR_COMMENT.tool) && context.kind === 'task'
        ? {
            declared: linear,
            actingAs: over.actingAs ?? null,
            missing: over.missing ?? null,
            personRule: over.personRule ?? null,
            defaultFor: (input) =>
              input.name === 'issue' ? 'ENG-12' : undefined,
            effectKey: () => over.effectKey ?? null,
            call: async (inputs) => {
              if (over.movedOnWhileCalling) {
                throw new LeaseLostError('run_1', 1);
              }
              called.push({ tool: tool.value, context, inputs });
              if (over.failing !== undefined && over.failing !== false) {
                return {
                  outcome: 'failed',
                  failure: {
                    blocked: false,
                    mayHaveTakenEffect: over.failing === 'without-an-answer',
                    reason: 'using linear.comment: down',
                  },
                };
              }
              return {
                outcome: 'answered',
                output: 'https://linear.app/acme/issue/ENG-12#comment-1',
              };
            },
          }
        : null,
  };

  const lineAt = over.lineAt === undefined ? 'station_1' : over.lineAt;

  const hooked: Hooked = { before: [], after: [], asked: [] };
  const recorded: ToolUsed[] = [];
  const taskViews: TaskViewsPort = {
    teamOf: async () => TASK_VIEW.teamId,
    of: async (taskId: string, runId: string | null) => {
      hooked.asked.push({ taskId, runId });
      return TASK_VIEW;
    },
    ofNew: async () => TASK_VIEW,
    ofPullRequest: async () => null,
  };
  const hooks: LifecycleHooksPort = {
    listens: async () => true,
    revisionOf: async () => null,
    beforePush: async () => ({ denial: null, afterFailure: false }),
    beforeRunStart: async () => ({ kind: 'allowed', sections: [] }),
    beforeReplayStart: async () => ({
      kind: 'allowed',
      sections: [],
      skipped: [],
    }),
    before: async (_task, event) => {
      if (over.hooksDown) {
        throw new Error('the hooks are unreachable');
      }
      hooked.before.push(event);
      return over.decision ?? { kind: 'allowed' };
    },
    after: async (_task, event, occurrence) => {
      if (over.afterFails) {
        throw new Error('the hooks are down');
      }
      hooked.after.push({ event, occurrence });
    },
  };
  const afterwards = new ToolUsedHooks(taskViews, hooks);

  const found = over.movedOnTo ? [run, over.movedOnTo] : [run];
  const requested = WorkRequesters.decode(run.requester);
  const dispatches = dispatchesOf(
    ...(requested && 'task' in requested
      ? [
          aTaskDispatch(
            run.runId,
            requested.task,
            StationId.of(over.dispatchedAt ?? 'station_1'),
          ),
        ]
      : requested
        ? [aChatDispatch(run.runId, requested.chat)]
        : run.requester.kind === 'replay'
          ? [
              aTrialDispatch(
                run.runId,
                RunId.of('run_0'),
                TaskId.of('task_1'),
                StationId.of('station_1'),
              ),
            ]
          : []),
  );
  const effects = over.effects ?? new InMemoryEffects();
  const handler = new UseToolHandler(
    runWorksOver(
      runLeasesOver(
        () => (found.length > 1 ? found.shift() : found[0]) ?? null,
      ),
      tasks,
      partial<ChatRepository>({ find: async () => chat() }),
      partial<LineMapsPort>({
        findByStation: async (stationId: StationId) =>
          stationId.value === lineAt ? LINE : null,
        ofTeam: async () => [LINE],
      }),
      dispatches,
      { now: () => NOW, sleep: async () => {} },
    ),
    new ToolSources(builtIns, integrationTools, catalog),
    taskViews,
    hooks,
    { generate: () => 'occurrence_1' },
    {
      record: async (use) => {
        if (over.recordingFails) {
          throw new Error('the outbox is unreachable');
        }
        recorded.push(use.used);
      },
      purgeBefore: async () => 0,
    },
    { now: () => NOW, sleep: async () => {} },
    effects,
  );

  const delivered = async () => {
    for (const event of recorded) {
      await afterwards.on(event);
    }
  };

  const useTool = async (
    tool: string,
    input: unknown = { title: 'Fix the queue' },
  ) => {
    try {
      return await handler.execute(
        new UseToolCommand('run_1', 'runner_1', tool, input),
      );
    } finally {
      if (!over.afterFails) {
        await delivered();
      }
    }
  };

  return {
    useTool,
    called,
    reconciled,
    current: () => current,
    hooked,
    recorded,
    delivered,
    effects,
  };
};

describe('UseToolHandler', () => {
  describe('a catalog tool', () => {
    const searching = () =>
      claimed(['catalog.web-search'], {
        catalog: ['catalog.web-search@1.1.0'],
      });

    it('is called by name, at the version the run was dispatched with', async () => {
      const { useTool, called } = using(searching());

      await expect(
        useTool('catalog.web-search', { query: 'queues' }),
      ).resolves.toEqual({ output: 'Three pages.', actingAs: null });
      expect(called[0]?.tool).toBe('catalog.web-search@1.1.0');
      expect(called[0]?.inputs.values).toEqual({ query: 'queues' });
    });

    it('is denied as the catalog denies the call itself', async () => {
      const { useTool } = using(searching(), {
        denied: { when: 'during', reason: 'wrong-kind' },
      });

      await expect(
        useTool('catalog.web-search', { query: 'queues' }),
      ).rejects.toMatchObject({
        kind: 'not-allowed',
        message: 'catalog_item_wrong_kind: denied here',
      });
    });

    it('is denied as catalog_item_unknown once the catalog no longer has it, and nothing is called', async () => {
      const { useTool, called } = using(searching(), {
        denied: { when: 'before', reason: 'unknown' },
      });

      await expect(
        useTool('catalog.web-search', { query: 'queues' }),
      ).rejects.toMatchObject({
        kind: 'not-allowed',
        message: 'catalog_item_unknown: denied here',
      });
      expect(called).toEqual([]);
    });

    it('is not found where the run pinned no version of it', async () => {
      const { useTool } = using(claimed(['catalog.web-search']));

      await expect(
        useTool('catalog.web-search', { query: 'queues' }),
      ).rejects.toMatchObject({ kind: 'not-found' });
    });
  });

  it('resolves no tool for a run that its task detached', async () => {
    const { useTool, called } = using(claimed(), { task: added() });

    await expect(useTool('pull-request')).rejects.toThrow(
      'is used on what a run works',
    );
    expect(called).toEqual([]);
  });

  it('hands the input of the agent to Spotlight’s own tool, for the run’s task and line, and answers with its answer', async () => {
    const { useTool, called } = using();

    await expect(useTool('pull-request')).resolves.toEqual({
      output: 'https://github.com/acme/widgets/pull/7',
      actingAs: null,
    });
    expect(called).toHaveLength(1);
    expect(called[0]?.inputs.values).toEqual({ title: 'Fix the queue' });
    const context = firstOf(called)?.context;

    if (context?.kind !== 'task') {
      throw new Error('expected a task tool context');
    }

    expect(context.taskId.value).toBe('task_1');
    expect(context.stationId.value).toBe('station_1');
  });

  it('hands a chat’s tool the chat and the team’s lines', async () => {
    const { useTool, called } = using(
      claimed(['propose-task'], {
        requested: 'chat',
      }),
    );

    await expect(
      useTool('propose-task', {
        line: 'delivery',
        station: 'backlog',
        title: 'Back off',
      }),
    ).resolves.toEqual({ output: 'Proposed.', actingAs: null });
    expect(called[0]?.context.kind).toBe('chat');
  });

  it('resolves no task’s tool from a chat', async () => {
    const { useTool, called } = using(
      claimed(['pull-request'], {
        requested: 'chat',
      }),
    );

    await expect(useTool('pull-request')).rejects.toMatchObject({
      kind: 'not-found',
    });
    expect(called).toEqual([]);
  });

  it('rejects what a tool does not take, and calls nothing', async () => {
    const { useTool, called } = using();

    await expect(
      useTool('pull-request', { title: 'Fix', colour: 'red' }),
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(called).toEqual([]);
  });

  it('rejects a tool that the run does not have enabled', async () => {
    const { useTool, called } = using(claimed([]));

    await expect(useTool('pull-request')).rejects.toMatchObject({
      kind: 'not-allowed',
    });
    expect(called).toEqual([]);
  });

  it('refuses a run that may not act beyond itself, and calls nothing', async () => {
    const { useTool, called } = using(claimed([], { requested: 'search' }));

    await expect(useTool('pull-request')).rejects.toMatchObject({
      kind: 'not-allowed',
    });
    expect(called).toEqual([]);
  });

  it('rejects a run that works nothing', async () => {
    const { useTool, called } = using(
      claimed(['pull-request'], { requested: 'spec' }),
    );

    await expect(useTool('pull-request')).rejects.toMatchObject({
      kind: 'conflict',
    });
    expect(called).toEqual([]);
  });

  it('resolves the tool on the line of the station the run was dispatched at, not where its task is now', async () => {
    const { useTool } = using(claimed(['pull-request']), {
      dispatchedAt: 'station_2',
      lineAt: 'station_2',
    });

    await expect(useTool('pull-request')).resolves.toEqual({
      output: 'https://github.com/acme/widgets/pull/7',
      actingAs: null,
    });
  });

  it('rejects where the station is on no line', async () => {
    const { useTool, called } = using(claimed(), { lineAt: null });

    await expect(useTool('pull-request')).rejects.toMatchObject({
      kind: 'not-found',
    });
    expect(called).toEqual([]);
  });

  it('says there is no such tool where a run has one enabled that nothing provides', async () => {
    const { useTool } = using(claimed(['pull-request', 'teleport']));

    await expect(useTool('teleport')).rejects.toMatchObject({
      kind: 'not-found',
    });
  });

  it('hands a tool a team’s integration offers to that integration, reading what the agent left out from the task', async () => {
    const { useTool, called } = using(claimed(['linear.comment']));

    await expect(
      useTool('linear.comment', { body: 'Fixed.' }),
    ).resolves.toEqual({
      output: 'https://linear.app/acme/issue/ENG-12#comment-1',
      actingAs: null,
    });
    expect(called[0]?.tool).toBe('linear.comment');
    expect(called[0]?.inputs.values).toEqual({
      issue: 'ENG-12',
      body: 'Fixed.',
    });
  });

  it('says there is no such tool where no integration of the team’s offers it', async () => {
    const { useTool } = using(claimed(['linear.close']));

    await expect(useTool('linear.close')).rejects.toMatchObject({
      kind: 'not-found',
    });
  });

  it('rejects a name that nobody would use for a tool', async () => {
    const { useTool } = using();

    await expect(useTool('Pull Request')).rejects.toMatchObject({
      kind: 'invalid',
    });
  });

  it('puts a tool that needs approving to a person instead of calling it, the run waiting on their answer', async () => {
    const { useTool, called, current } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
    });

    await expect(
      useTool('linear.comment', { body: 'Fixed.' }),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect(called).toEqual([]);

    const asked = itemAt(current().notes, current().notes.length - 1);
    expect(asked?.kind).toBe('asked');
    expect(asked?.form).toBe('approval');
    expect(asked?.approval?.subject.kind).toBe('tool-call');
    expect(asked?.approval?.subject.name).toBe('linear.comment');
    expect(asked?.approval?.subject.writtenInputs).toEqual([
      { name: 'body', value: 'Fixed.' },
      { name: 'issue', value: 'ENG-12' },
    ]);
    expect(asked?.approval?.because).toBe(NEEDS_APPROVAL.because);
    expect(asked?.approval?.status).toBe('pending');
    expect(asked?.approval?.at?.value).toBe('station_1');
    expect(asked?.body.value).toContain('It posts publicly');
    expect(asked?.body.value).toContain('Fixed.');
    expect(current().running).toBe(true);
    expect(current().working).toBe(false);
  });

  it('keeps the intent of the agent on the ask, apart from what the tool takes', async () => {
    const { useTool, current } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
    });

    await expect(
      useTool('linear.comment', {
        body: 'Fixed.',
        intent: 'post the fix on ENG-12, publicly under the team’s name',
      }),
    ).rejects.toMatchObject({ kind: 'conflict' });

    const asked = current().notes[current().notes.length - 1]?.approval;
    expect(asked?.intent?.value).toBe(
      'post the fix on ENG-12, publicly under the team’s name',
    );
    expect(asked?.subject.writtenInputs.map((each) => each.name)).toEqual([
      'body',
      'issue',
    ]);
  });

  it('asks once while an answer from a person is still pending', async () => {
    const { useTool, current } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
    });

    await expect(useTool('linear.comment', { body: 'Fixed.' })).rejects.toThrow(
      "needs a person's approval",
    );
    const asked = current().notes.length;
    await expect(useTool('linear.comment', { body: 'Fixed.' })).rejects.toThrow(
      "needs a person's approval",
    );

    expect(current().notes).toHaveLength(asked);
  });

  describe('a rule the person it acts as set', () => {
    const ALICE = UserId.of('user_alice');

    const ruling = (rule: string): PersonRule => ({
      rule: ToolRule.of(rule),
      personId: ALICE,
      personName: 'Alice',
    });

    describe('in a replay, which keeps to itself', () => {
      const replaying = () =>
        claimed(['linear.comment'], { requested: 'replay' });

      it('calls a read-only tool on the task of its original, as no person, with no hook', async () => {
        const { useTool, called, hooked } = using(replaying(), {
          readOnly: true,
        });

        await useTool('linear.comment', { body: 'What happened?' });

        expect(called.map((each) => each.context)).toEqual([
          expect.objectContaining({
            kind: 'task',
            taskId: TaskId.of('task_1'),
            requester: null,
          }),
        ]);
        expect(hooked.before).toEqual([]);
      });

      it('refuses a tool that can change data before it asks anyone to connect, and calls nothing', async () => {
        const { useTool, called, current } = using(replaying(), {
          missing: {
            integration: 'linear',
            integrationName: 'Linear',
            personId: ALICE.value,
            because: 'not-connected',
            host: null,
          },
        });
        const before = current().notes.length;

        await expect(
          useTool('linear.comment', { body: 'Fixed.' }),
        ).rejects.toThrow(/acts on nothing beyond its own result/);
        expect(called).toEqual([]);
        expect(current().notes).toHaveLength(before);
      });

      it('asks no person to approve a read-only tool that a person’s rule gates, and calls nothing', async () => {
        const { useTool, called, current } = using(replaying(), {
          readOnly: true,
          personRule: ruling('needs-approval'),
        });
        const before = current().notes.length;

        await expect(
          useTool('linear.comment', { body: 'What happened?' }),
        ).rejects.toThrow(/asks no person/);
        expect(called).toEqual([]);
        expect(current().notes).toHaveLength(before);
      });
    });

    const lastAsked = (current: () => Task) =>
      current().notes[current().notes.length - 1]?.approval;

    it('asks them first where they ask to approve a tool the team allows', async () => {
      const { useTool, called, current } = using(claimed(['linear.comment']), {
        personRule: ruling('needs-approval'),
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.', intent: 'post the fix' }),
      ).rejects.toMatchObject({ kind: 'conflict' });

      expect(called).toEqual([]);
      expect(lastAsked(current)?.askedOf?.equals(ALICE)).toBe(true);
      expect(lastAsked(current)?.because).toBe(
        'Alice wants to approve each call made with their Linear connection.',
      );
      expect(lastAsked(current)?.intent?.value).toBe('post the fix');
    });

    it('still asks the team where they allow a tool the team gates', async () => {
      const { useTool, called, current } = using(claimed(['linear.comment']), {
        approval: NEEDS_APPROVAL,
        personRule: ruling('allowed'),
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({ kind: 'conflict' });

      expect(called).toEqual([]);
      expect(lastAsked(current)?.askedOf).toBeNull();
      expect(lastAsked(current)?.because).toBe(NEEDS_APPROVAL.because);
    });

    it('asks only them, for the team’s reason, where both ask', async () => {
      const { useTool, current } = using(claimed(['linear.comment']), {
        approval: NEEDS_APPROVAL,
        personRule: ruling('needs-approval'),
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toThrow("needs a person's approval");

      expect(lastAsked(current)?.askedOf?.equals(ALICE)).toBe(true);
      expect(lastAsked(current)?.because).toBe(NEEDS_APPROVAL.because);
    });

    it('sends nothing and asks nobody where they block it, whatever the team says', async () => {
      for (const approval of [null, NEEDS_APPROVAL]) {
        const { useTool, called, current } = using(
          claimed(['linear.comment']),
          {
            approval,
            personRule: ruling('blocked'),
          },
        );
        const before = current().notes.length;

        await expect(
          useTool('linear.comment', { body: 'Fixed.' }),
        ).rejects.toMatchObject({
          kind: 'not-allowed',
          message: expect.stringContaining('Alice blocks it') as unknown,
        });
        expect(called).toEqual([]);
        expect(current().notes).toHaveLength(before);
      }
    });
  });

  it('calls a tool the person approved, and spends that approval on the one call', async () => {
    const approved = task().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(RunId.of('run_1')),
      },
      RunId.of('run_1'),
      null,
    ).task;

    const { useTool, called, current } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
      task: Task.rehydrate({
        ...approved.answerAs(
          { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
          NotePosition.of(approved.notes.length - 1),
          {
            line: null,
            body: TaskNoteBody.of('Approved.'),
            at: NOW,
            voice: Voice.person(UserId.of('user_1')),
          },
          'approved',
        ),
        currentRunId: RunId.of('run_1'),
      }),
    });

    await expect(
      useTool('linear.comment', { body: 'Fixed.' }),
    ).resolves.toEqual({
      output: 'https://linear.app/acme/issue/ENG-12#comment-1',
      actingAs: null,
    });
    expect(called).toHaveLength(1);
    expect(current().notes.find((note) => note.approval)?.approval?.spent).toBe(
      true,
    );
  });

  it('calls the tool with what the person changed it to, where they approved it with changes', async () => {
    const approved = task().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(RunId.of('run_1')),
      },
      RunId.of('run_1'),
      null,
    ).task;

    const { useTool, called } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
      task: Task.rehydrate({
        ...approved.answerAs(
          { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
          NotePosition.of(approved.notes.length - 1),
          {
            line: null,
            body: TaskNoteBody.of('Approved.'),
            at: NOW,
            voice: Voice.person(UserId.of('user_1')),
          },
          'approved',
          { issue: 'ENG-12', body: 'Fixed in #41.' },
        ),
        currentRunId: RunId.of('run_1'),
      }),
    });

    await useTool('linear.comment', { body: 'Fixed.' });

    expect(called.map((each) => each.inputs.values)).toEqual([
      { issue: 'ENG-12', body: 'Fixed in #41.' },
    ]);
  });

  describe('a call that a person changed before approving it', () => {
    const changed = (
      over: Parameters<typeof using>[1] = {},
    ): ReturnType<typeof using> => {
      const asked = task().clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(
            Tool.of('linear.comment'),
            ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
          ),
        ),
        NEEDS_APPROVAL,
        {
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
          voice: Voice.station(RunId.of('run_1')),
        },
        RunId.of('run_1'),
        null,
      ).task;

      return using(claimed(['linear.comment']), {
        approval: NEEDS_APPROVAL,
        task: Task.rehydrate({
          ...asked.answerAs(
            {
              person: UserId.of('user_1'),
              team: MEMBER,
              actors: everybodyActs,
            },
            NotePosition.of(asked.notes.length - 1),
            {
              line: null,
              body: TaskNoteBody.of('Approved.'),
              at: NOW,
              voice: Voice.person(UserId.of('user_1')),
            },
            'approved',
            { issue: 'ENG-12', body: 'Fixed in #41.' },
          ),
          currentRunId: RunId.of('run_1'),
        }),
        ...over,
      });
    };

    it('is not sent again where it got no answer and the run asks for the changed call itself', async () => {
      const { useTool, called } = changed({ failing: 'without-an-answer' });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toThrow('down');
      await expect(
        useTool('linear.comment', { body: 'Fixed in #41.' }),
      ).rejects.toThrow('the outcome is unknown. Nothing was sent this time.');
      expect(called).toHaveLength(1);
    });

    it('is not sent where the run already made the changed call, and hears its answer, with no hook called', async () => {
      const before = using(claimed(['linear.comment']));
      const answer = await before.useTool('linear.comment', {
        body: 'Fixed in #41.',
      });
      const { useTool, called, hooked } = changed({ effects: before.effects });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).resolves.toEqual(answer);
      expect(called).toEqual([]);
      expect(hooked.before).toEqual([]);
    });

    it('hands the approval back where Spotlight cannot look the changed call up', async () => {
      class Unreadable extends InMemoryEffects {
        override async find(effect: Effect) {
          if (JSON.stringify(effect.request).includes('Fixed in #41.')) {
            throw new Error('the ledger is unreachable');
          }

          return super.find(effect);
        }
      }
      const { useTool, called, current } = changed({
        effects: new Unreadable(),
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toThrow('the ledger is unreachable');
      expect(called).toEqual([]);
      expect(
        current().notes.find((note) => note.approval)?.approval?.spent,
      ).toBe(false);
    });

    it('is sent once where all calls of the tool have one key', async () => {
      const { useTool, called } = changed({ effectKey: 'ENG-12' });

      await useTool('linear.comment', { body: 'Fixed.' });
      await useTool('linear.comment', { body: 'Fixed.' });

      expect(called).toHaveLength(1);
    });
  });

  it('keeps the approval spent, and reports no failure, where the call succeeded but could not be recorded', async () => {
    const asked = task().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(RunId.of('run_1')),
      },
      RunId.of('run_1'),
      null,
    ).task;
    const granted = asked.answerAs(
      { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
      NotePosition.of(asked.notes.length - 1),
      {
        line: null,
        body: TaskNoteBody.of('Approved.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_1')),
      },
      'approved',
    );

    const { useTool, called, current, recorded } = using(
      claimed(['linear.comment']),
      {
        approval: NEEDS_APPROVAL,
        recordingFails: true,
        task: Task.rehydrate({ ...granted, currentRunId: RunId.of('run_1') }),
      },
    );

    await expect(useTool('linear.comment', { body: 'Fixed.' })).rejects.toThrow(
      'the outbox is unreachable',
    );
    expect(called).toHaveLength(1);
    expect(recorded).toEqual([]);
    const approval = current().notes.find((note) => note.approval)?.approval;
    expect(approval?.spent).toBe(true);
    expect(approval?.grants).toBe(false);
  });

  it('hands the approval back where the call it was spent on failed', async () => {
    const asked = task().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(RunId.of('run_1')),
      },
      RunId.of('run_1'),
      null,
    ).task;
    const granted = asked.answerAs(
      { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
      NotePosition.of(asked.notes.length - 1),
      {
        line: null,
        body: TaskNoteBody.of('Approved.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_1')),
      },
      'approved',
    );

    const { useTool, called, current } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
      failing: true,
      task: Task.rehydrate({ ...granted, currentRunId: RunId.of('run_1') }),
    });

    await expect(
      useTool('linear.comment', { body: 'Fixed.' }),
    ).rejects.toMatchObject({ kind: 'upstream-error' });
    expect(called).toHaveLength(1);
    expect(
      current().notes.find((note) => note.approval)?.approval?.grants,
    ).toBe(true);
  });

  it('hands the approval back on the task as it is now, where the task changed while the call failed', async () => {
    const asked = task().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(RunId.of('run_1')),
      },
      RunId.of('run_1'),
      null,
    ).task;
    const granted = asked.answerAs(
      { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
      NotePosition.of(asked.notes.length - 1),
      {
        line: null,
        body: TaskNoteBody.of('Approved.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_1')),
      },
      'approved',
    );

    const { useTool, called, current } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
      failing: true,
      changedWhileCalling: true,
      task: Task.rehydrate({ ...granted, currentRunId: RunId.of('run_1') }),
    });

    await expect(
      useTool('linear.comment', { body: 'Fixed.' }),
    ).rejects.toMatchObject({ kind: 'upstream-error' });
    expect(called).toHaveLength(1);
    expect(
      current().notes.find((note) => note.approval)?.approval?.grants,
    ).toBe(true);
  });

  it('does not call a tool the person rejected, in their own words, without asking again', async () => {
    const asked = task().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(RunId.of('run_1')),
      },
      RunId.of('run_1'),
      null,
    ).task;
    const rejected = asked.answerAs(
      { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
      NotePosition.of(asked.notes.length - 1),
      {
        line: null,
        body: TaskNoteBody.of('Not before the release.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_1')),
      },
      'dismissed',
    );

    const { useTool, called, current } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
      task: Task.rehydrate({ ...rejected, currentRunId: RunId.of('run_1') }),
    });
    const before = current().notes.length;

    await expect(
      useTool('linear.comment', { body: 'Fixed.' }),
    ).rejects.toMatchObject({ kind: 'not-allowed' });
    expect(called).toEqual([]);
    expect(current().notes).toHaveLength(before);
  });

  it('asks again where the person answered in words without deciding', async () => {
    const asked = task().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(RunId.of('run_1')),
      },
      RunId.of('run_1'),
      null,
    ).task;
    const talkedBack = asked.answerAs(
      { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
      NotePosition.of(asked.notes.length - 1),
      {
        line: null,
        body: TaskNoteBody.of('Mention the ticket too.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_1')),
      },
    );

    const { useTool, called, current } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
      task: Task.rehydrate({ ...talkedBack, currentRunId: RunId.of('run_1') }),
    });

    await expect(
      useTool('linear.comment', { body: 'Fixed.' }),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect(called).toEqual([]);
    expect(
      current().notes.filter((note) => note.approval?.open === true),
    ).toHaveLength(2);
    expect(current().awaitingReview).toBe(true);
  });

  it('asks again where the agent changed what it would send', async () => {
    const asked = task().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(RunId.of('run_1')),
      },
      RunId.of('run_1'),
      null,
    ).task;
    const granted = asked.answerAs(
      { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
      NotePosition.of(asked.notes.length - 1),
      {
        line: null,
        body: TaskNoteBody.of('Approved.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_1')),
      },
      'approved',
    );

    const { useTool, called } = using(claimed(['linear.comment']), {
      approval: NEEDS_APPROVAL,
      task: Task.rehydrate({ ...granted, currentRunId: RunId.of('run_1') }),
    });

    await expect(
      useTool('linear.comment', { body: 'Something else.' }),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect(called).toEqual([]);
  });

  it('tells the agent in the manifest that a tool has to be approved', () => {
    expect(
      toolManifestOf(
        DeclaredTool.of({
          readOnly: false,
          tool: LINEAR_COMMENT.tool,
          description: LINEAR_COMMENT.description,
          approval: NEEDS_APPROVAL,
        }),
      ).description,
    ).toContain('Needs a person’s approval');
  });

  describe('an effect on another service', () => {
    const COMMENTED = {
      output: 'https://linear.app/acme/issue/ENG-12#comment-1',
      actingAs: null,
    };

    it('happens once in a run: the same call again answers what the first one did', async () => {
      const { useTool, called } = using(claimed(['linear.comment']));

      await useTool('linear.comment', { body: 'Fixed.' });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).resolves.toEqual(COMMENTED);
      expect(called).toHaveLength(1);
    });

    it('happens once across the attempts of a run', async () => {
      const first = using(claimed(['linear.comment']));
      await first.useTool('linear.comment', { body: 'Fixed.' });

      const retried = using(claimed(['linear.comment']), {
        effects: first.effects,
      });

      await expect(
        retried.useTool('linear.comment', { body: 'Fixed.' }),
      ).resolves.toEqual(COMMENTED);
      expect(retried.called).toEqual([]);
    });

    it('happens again for other inputs, where the inputs tell one effect from another', async () => {
      const { useTool, called } = using(claimed(['linear.comment']));

      await useTool('linear.comment', { body: 'Fixed.' });
      await useTool('linear.comment', { body: 'Fixed, and tested.' });

      expect(called).toHaveLength(2);
    });

    it('refuses other inputs under a key the tool already used, and tells what it answered', async () => {
      const { useTool, called } = using(claimed(['linear.comment']), {
        effectKey: 'ENG-12',
      });

      await useTool('linear.comment', { body: 'Fixed.' });

      await expect(
        useTool('linear.comment', { body: 'Fixed, and tested.' }),
      ).rejects.toMatchObject({
        kind: 'conflict',
        message: expect.stringContaining(
          'https://linear.app/acme/issue/ENG-12#comment-1',
        ) as unknown,
      });
      expect(called).toHaveLength(1);
    });

    it('may happen again after the service answered with an error', async () => {
      const failing = using(claimed(['linear.comment']), { failing: true });
      await expect(
        failing.useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toThrow('down');

      const retried = using(claimed(['linear.comment']), {
        effects: failing.effects,
      });

      await expect(
        retried.useTool('linear.comment', { body: 'Fixed.' }),
      ).resolves.toEqual(COMMENTED);
      expect(retried.called).toHaveLength(1);
    });

    it('never happens again after a call that got no answer, and says it may already have', async () => {
      const failing = using(claimed(['linear.comment']), {
        failing: 'without-an-answer',
      });
      await expect(
        failing.useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toThrow('down');

      const retried = using(claimed(['linear.comment']), {
        effects: failing.effects,
      });

      await expect(
        retried.useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({
        kind: 'conflict',
        message: expect.stringContaining(
          'Check whether the original call took effect',
        ) as unknown,
      });
      expect(retried.called).toEqual([]);
    });

    it('is not kept for a tool that only reads', async () => {
      const { useTool, called, effects } = using(claimed(['linear.comment']), {
        readOnly: true,
      });

      await useTool('linear.comment', { body: 'Fixed.' });
      await useTool('linear.comment', { body: 'Fixed.' });

      expect(called).toHaveLength(2);
      expect(effects.rows.size).toBe(0);
    });
  });

  describe('a pull request whose opening Spotlight did not learn the outcome of (R11-P2-96)', () => {
    const OPENED = {
      output: 'https://github.com/acme/widgets/pull/7',
      actingAs: null,
    };
    const CLAIMED_AT = new Date(NOW.getTime() - 20 * 60_000);

    const unanswered = async (at = CLAIMED_AT) => {
      const first = using(claimed(), {
        openingUnanswered: true,
        effects: new InMemoryEffects(() => at),
      });

      await expect(first.useTool('pull-request')).rejects.toThrow(
        'Server Error',
      );

      return first.effects;
    };

    it('answers with the one GitHub has open from the branch, and opens none', async () => {
      const effects = await unanswered();
      const retried = using(claimed(), {
        effects,
        reconciliation: { kind: 'took-effect', output: OPENED.output },
      });

      await expect(retried.useTool('pull-request')).resolves.toEqual(OPENED);
      await expect(retried.useTool('pull-request')).resolves.toEqual(OPENED);
      expect(retried.reconciled).toEqual([CLAIMED_AT]);
      expect(retried.called).toEqual([]);
      expect(retried.recorded).toHaveLength(1);
    });

    it('opens it where GitHub has none from the branch', async () => {
      const effects = await unanswered();
      const retried = using(claimed(), {
        effects,
        reconciliation: { kind: 'no-effect' },
      });

      await expect(retried.useTool('pull-request')).resolves.toEqual(OPENED);
      expect(retried.called).toHaveLength(1);
    });

    it('stays unknown, and opens none, while GitHub cannot be reached', async () => {
      const effects = await unanswered();
      const retried = using(claimed(), {
        effects,
        reconciliation: { kind: 'unknown' },
      });

      await expect(retried.useTool('pull-request')).rejects.toMatchObject({
        kind: 'conflict',
        message: expect.stringContaining('the outcome is unknown') as unknown,
      });
      expect(retried.called).toEqual([]);
    });

    it('does not look up a call that may still be running, and tells when it will', async () => {
      const effects = await unanswered(new Date(NOW.getTime() - 60_500));
      const retried = using(claimed(), {
        effects,
        reconciliation: { kind: 'no-effect' },
      });

      await expect(retried.useTool('pull-request')).rejects.toMatchObject({
        kind: 'conflict',
        message:
          'The outcome of pull-request is unknown. Spotlight will check at 09:09 UTC. Call again then.',
      });
      expect(retried.reconciled).toEqual([]);
      expect(retried.called).toEqual([]);
    });

    it('keeps the claim for a person who answers while the call may still run, and tells when Spotlight checks', async () => {
      const effects = await unanswered(new Date(NOW.getTime() - 2 * 60_000));
      const askedAt = new Date(NOW.getTime() - 60_000);
      await effects.releaseStarted(
        RunEffectScopes.ofRun(RunId.of('run_1')),
        UnknownOutcomes.releaseCutoff(askedAt, NOW),
      );
      const retried = using(claimed(), {
        effects,
        reconciliation: { kind: 'no-effect' },
      });

      await expect(retried.useTool('pull-request')).rejects.toMatchObject({
        kind: 'conflict',
        message: expect.stringContaining('will check at 09:08 UTC') as unknown,
      });
      expect(retried.called).toEqual([]);
    });

    it('looks up nothing for a run that lost its runner', async () => {
      const effects = await unanswered();
      const leased = claimed();
      const retried = using(leased, {
        effects,
        reconciliation: { kind: 'took-effect', output: OPENED.output },
        movedOnTo: { ...leased, attempt: 2 },
      });

      await expect(retried.useTool('pull-request')).rejects.toMatchObject({
        kind: 'conflict',
      });
      expect(retried.reconciled).toEqual([]);
      await expect(
        effects.find({
          scope: 'run:run_1:tool:pull-request',
          key: null,
          request: { title: 'Fix the queue' },
        }),
      ).resolves.toMatchObject({ state: 'started' });
    });

    it('opens it once a person cleared the unknown outcome of the run', async () => {
      const effects = await unanswered();
      await effects.releaseStarted(
        RunEffectScopes.ofRun(RunId.of('run_1')),
        NOW,
      );
      const retried = using(claimed(), { effects });

      await expect(retried.useTool('pull-request')).resolves.toEqual(OPENED);
      expect(retried.called).toHaveLength(1);
    });
  });

  describe('hooks', () => {
    it('calls the hooks before a tool is used, with its input', async () => {
      const { useTool, hooked } = using(claimed(['linear.comment']));

      await useTool('linear.comment', { body: 'Fixed.' });

      expect(hooked.asked[0]).toEqual({ taskId: 'task_1', runId: 'run_1' });
      expect(hooked.before).toEqual([
        {
          on: 'tool.using',
          tool: 'linear.comment',
          inputs: { issue: 'ENG-12', body: 'Fixed.' },
        },
      ]);
    });

    it('calls nothing and tells the agent why when a hook denies it', async () => {
      const { useTool, called, hooked } = using(claimed(['linear.comment']), {
        decision: {
          kind: 'denied',
          reason: 'The hook core/dba-review denied the call: not on a Friday.',
        },
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({
        kind: 'not-allowed',
        message:
          'A hook stopped linear.comment, so nothing was sent. The hook core/dba-review denied the call: not on a Friday.',
      });
      expect(called).toEqual([]);
      expect(hooked.after).toEqual([]);
    });

    it('calls no hook while the tool waits on a person’s approval', async () => {
      const { useTool, hooked } = using(claimed(['linear.comment']), {
        approval: NEEDS_APPROVAL,
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({ kind: 'conflict' });
      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({ kind: 'conflict' });
      expect(hooked.before).toEqual([]);
    });

    it('hands a person’s approval back when a hook denies the call it was spent on', async () => {
      const asked = task().clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(
            Tool.of('linear.comment'),
            ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
          ),
        ),
        NEEDS_APPROVAL,
        {
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
          voice: Voice.station(RunId.of('run_1')),
        },
        RunId.of('run_1'),
        null,
      ).task;
      const granted = asked.answerAs(
        { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
        NotePosition.of(asked.notes.length - 1),
        {
          line: null,
          body: TaskNoteBody.of('Approved.'),
          at: NOW,
          voice: Voice.person(UserId.of('user_1')),
        },
        'approved',
      );

      const { useTool, called, hooked, current } = using(
        claimed(['linear.comment']),
        {
          approval: NEEDS_APPROVAL,
          decision: { kind: 'denied', reason: 'Not today.' },
          task: Task.rehydrate({ ...granted, currentRunId: RunId.of('run_1') }),
        },
      );

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({ kind: 'not-allowed' });
      expect(hooked.before).toHaveLength(1);
      expect(called).toEqual([]);
      const approval = current().notes.find((note) => note.approval)?.approval;
      expect(approval?.grants).toBe(true);
      expect(approval?.spent).toBe(false);
    });

    it('hands a person’s approval back when the hooks could not be called', async () => {
      const asked = task().clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(
            Tool.of('linear.comment'),
            ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
          ),
        ),
        NEEDS_APPROVAL,
        {
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
          voice: Voice.station(RunId.of('run_1')),
        },
        RunId.of('run_1'),
        null,
      ).task;
      const granted = asked.answerAs(
        { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
        NotePosition.of(asked.notes.length - 1),
        {
          line: null,
          body: TaskNoteBody.of('Approved.'),
          at: NOW,
          voice: Voice.person(UserId.of('user_1')),
        },
        'approved',
      );

      const { useTool, called, current } = using(claimed(['linear.comment']), {
        approval: NEEDS_APPROVAL,
        hooksDown: true,
        task: Task.rehydrate({ ...granted, currentRunId: RunId.of('run_1') }),
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toThrow('the hooks are unreachable');
      expect(called).toEqual([]);
      const approval = current().notes.find((note) => note.approval)?.approval;
      expect(approval?.grants).toBe(true);
      expect(approval?.spent).toBe(false);
    });

    it('calls nothing where the run moved on to another attempt while the hooks were called', async () => {
      const leased = claimed(['linear.comment']);
      const { useTool, called, hooked } = using(leased, {
        movedOnTo: { ...leased, attempt: 2 },
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({ kind: 'conflict' });
      expect(hooked.before).toHaveLength(1);
      expect(called).toEqual([]);
      expect(hooked.after).toEqual([]);
    });

    it('hands the approval back and records no use where the run moved on as the tool was about to be called', async () => {
      const asked = task().clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(
            Tool.of('linear.comment'),
            ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
          ),
        ),
        NEEDS_APPROVAL,
        {
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
          voice: Voice.station(RunId.of('run_1')),
        },
        RunId.of('run_1'),
        null,
      ).task;
      const granted = asked.answerAs(
        { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
        NotePosition.of(asked.notes.length - 1),
        {
          line: null,
          body: TaskNoteBody.of('Approved.'),
          at: NOW,
          voice: Voice.person(UserId.of('user_1')),
        },
        'approved',
      );
      const { useTool, called, recorded, current } = using(
        claimed(['linear.comment']),
        {
          approval: NEEDS_APPROVAL,
          movedOnWhileCalling: true,
          task: Task.rehydrate({ ...granted, currentRunId: RunId.of('run_1') }),
        },
      );

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({ kind: 'conflict' });
      expect(called).toEqual([]);
      expect(recorded).toEqual([]);
      const approval = current().notes.find((note) => note.approval)?.approval;
      expect(approval?.spent).toBe(false);
    });

    it('tells the hooks a tool was used, with what it answered', async () => {
      const { useTool, hooked } = using(claimed(['linear.comment']));

      await useTool('linear.comment', { body: 'Fixed.' });

      expect(hooked.after).toEqual([
        {
          event: {
            on: 'tool.used',
            tool: 'linear.comment',
            inputs: { issue: 'ENG-12', body: 'Fixed.' },
            output: 'https://linear.app/acme/issue/ENG-12#comment-1',
            failed: false,
          },
          occurrence: 'occurrence_1',
        },
      ]);
    });

    it('carries what a tool answered as text, whatever its fields are called', async () => {
      const { useTool, recorded } = using(claimed(['linear.comment']));

      await useTool('linear.comment', { body: 'Fixed.' });

      expect(recorded[0]?.output.json).toBe(
        '"https://linear.app/acme/issue/ENG-12#comment-1"',
      );
    });

    it('tells the hooks a tool failed, and still answers with its failure', async () => {
      const { useTool, hooked } = using(claimed(['linear.comment']), {
        failing: true,
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({ kind: 'upstream-error' });
      expect(hooked.after[0]?.event.failed).toBe(true);
      expect(hooked.after[0]?.event.output).toMatch(/down/);
    });

    it('answers with the tool’s answer, leaving the hooks after it to their own reaction', async () => {
      const { useTool, recorded, delivered } = using(
        claimed(['linear.comment']),
        {
          afterFails: true,
        },
      );

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).resolves.toEqual({
        output: 'https://linear.app/acme/issue/ENG-12#comment-1',
        actingAs: null,
      });
      expect(recorded).toEqual([
        expect.objectContaining({ kind: 'tool.used' }),
      ]);
      await expect(delivered()).rejects.toThrow('the hooks are down');
    });

    it('records no use of a chat’s tool', async () => {
      const { useTool, recorded } = using(
        claimed(['propose-task'], { requested: 'chat' }),
      );

      await useTool('propose-task', {
        line: 'delivery',
        station: 'backlog',
        title: 'Back off',
      });

      expect(recorded).toEqual([]);
    });

    it('calls no hooks about a chat’s tool', async () => {
      const { useTool, hooked } = using(
        claimed(['propose-task'], {
          requested: 'chat',
        }),
      );

      await useTool('propose-task', {
        line: 'delivery',
        station: 'backlog',
        title: 'Back off',
      });

      expect(hooked.before).toEqual([]);
      expect(hooked.after).toEqual([]);
    });
  });

  describe('a tool that acts as the person who started the task', () => {
    const MISSING: ConnectionMissingDto = {
      integration: 'linear',
      integrationName: 'Linear',
      personId: 'user_1',
      because: 'not-connected',
      host: null,
    };

    it('asks that person to connect, sends nothing, and never asks for approval', async () => {
      const { useTool, called, current, recorded } = using(
        claimed(['linear.comment']),
        { missing: MISSING, approval: NEEDS_APPROVAL },
      );

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({
        kind: 'conflict',
        message: expect.stringContaining("haven't connected Linear") as unknown,
      });

      const asked = itemAt(current().notes, current().notes.length - 1);
      expect(called).toEqual([]);
      expect(recorded).toEqual([]);
      expect(asked?.form).toBe('connection');
      expect(asked?.approval).toBeNull();
      expect(asked?.connectionAsk?.personId.value).toBe('user_1');
      expect(asked?.connectionAsk?.integration.value).toBe('linear');
      expect(current().assignee?.value).toBe('user_1');
      expect(current().awaitingReview).toBe(true);
    });

    it('names the host that a changed integration now also uses', async () => {
      const { useTool, current } = using(claimed(['linear.comment']), {
        missing: { ...MISSING, because: 'new-host', host: 'files.example.com' },
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({ kind: 'conflict' });

      const asked = itemAt(current().notes, current().notes.length - 1);
      expect(asked?.connectionAsk?.newHost).toBe('files.example.com');
    });

    it('asks only once while the person has not answered', async () => {
      const { useTool, current } = using(claimed(['linear.comment']), {
        missing: MISSING,
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toThrow('acts as the person who started this task');
      const once = current().notes.length;
      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toThrow('acts as the person who started this task');

      expect(current().notes.length).toBe(once);
    });

    it('is denied, never falling back to the team, when nobody started the task', async () => {
      const { useTool, called, current } = using(claimed(['linear.comment']), {
        missing: { ...MISSING, personId: null, because: 'no-requester' },
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({
        kind: 'not-allowed',
        message: expect.stringContaining('nobody started this task') as unknown,
      });
      expect(called).toEqual([]);
      expect(current().awaitingReview).toBe(false);
    });

    it('is denied, asking nobody, while the task already waits on someone else', async () => {
      const waitingOnApproval = task().clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(
            Tool.of('linear.comment'),
            ToolInputs.of({ issue: 'ENG-12', body: 'Other.' }),
          ),
        ),
        NEEDS_APPROVAL,
        {
          line: null,
          body: TaskNoteBody.of('Approve?'),
          at: NOW,
          voice: Voice.station(RunId.of('run_1')),
        },
        RunId.of('run_1'),
        null,
      ).task;
      const { useTool, called, current } = using(claimed(['linear.comment']), {
        missing: MISSING,
        task: waitingOnApproval,
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({
        kind: 'not-allowed',
        message: expect.stringContaining(
          'already waiting on someone',
        ) as unknown,
      });
      expect(called).toEqual([]);
      expect(current().notes.some((each) => each.connectionAsk !== null)).toBe(
        false,
      );
    });

    it('is denied when the person who started it left the team', async () => {
      const { useTool, called } = using(claimed(['linear.comment']), {
        missing: { ...MISSING, because: 'not-a-member' },
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).rejects.toMatchObject({
        kind: 'not-allowed',
        message: expect.stringContaining('no longer on the team') as unknown,
      });
      expect(called).toEqual([]);
    });

    it('records whose connection the call acted with, and answers with it', async () => {
      const { useTool, recorded } = using(claimed(['linear.comment']), {
        actingAs: ToolActingAs.person(UserId.of('user_1'), '@alice'),
      });

      await expect(
        useTool('linear.comment', { body: 'Fixed.' }),
      ).resolves.toEqual({
        output: 'https://linear.app/acme/issue/ENG-12#comment-1',
        actingAs: {
          actsAs: 'requester',
          personId: 'user_1',
          linkedAccount: '@alice',
        },
      });

      const used = firstOf(recorded);
      expect(used?.actingAs?.personId?.value).toBe('user_1');
      expect(used?.actingAs?.linkedAccount).toBe('@alice');
    });
  });
});
