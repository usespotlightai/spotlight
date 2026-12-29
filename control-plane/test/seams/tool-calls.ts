// The tool calls of a run through UseToolHandler, with a service in memory that does what the test says.
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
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
import { ToolMayHaveTakenEffectError } from '@work/application/errors/tool-may-have-taken-effect.error';
import type { ToolCallResultDto } from '@work/application/ports/integration-tool-calls.port';
import type {
  ResolvedTool,
  ToolReconciliation,
} from '@work/application/ports/integration-tools.port';
import type {
  HookDecision,
  LifecycleHooksPort,
} from '@work/application/ports/lifecycle-hooks.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { leasedRun } from '@work/application/ports/runs.fake-spec';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import type { BuiltInTools } from '@work/application/services/built-in-tools.service';
import type { RunCatalog } from '@work/application/services/run-catalog.service';
import {
  aTaskDispatch,
  aTrialDispatch,
  dispatchesOf,
  runWorksOver,
} from '@work/application/services/run-works.fake-spec';
import { ToolSources } from '@work/application/services/tool-sources.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { ToolUsed } from '@work/domain/events/tool-used.event';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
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
import { Voice } from '@work/domain/value-objects/voice.vo';

export const COMMENT = Tool.of('linear.comment');

export const ALICE = UserId.of('user_alice');

const RUN = RunId.of('run_1');
const RUNNER = 'runner_1';
const TASK = TaskId.of('task_1');
const TEAM = TeamId.of('team_1');
const STATION = StationId.of('station_1');

const LINE = partial<LineMap>({
  id: LineId.of('line_1'),
  teamId: TEAM,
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

export const commentTool = (
  readOnly: boolean,
  approval: ApprovalNeeded | null,
): DeclaredTool =>
  DeclaredTool.of({
    tool: COMMENT,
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
    providedBy: 'Linear',
    readOnly,
    approval,
  });

const workedTask = (now: Date): Task =>
  Task.rehydrate({
    ...Task.add({
      line: lineMapOf({
        id: LineId.of('line_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TEAM,
        key: LineKey.of('delivery'),
        name: LineName.of('Delivery'),
        stations: (['backlog', 'completed'] as const).map((kind, position) =>
          stationOf({
            id: kind === 'backlog' ? STATION : StationId.of('station_2'),
            key: StationKey.of(kind),
            name: StationName.of(kind),
            position,
            kind,
          }),
        ),
      }),
      at: STATION,
      title: TaskTitle.of('Fix the queue'),
      rank: TaskRank.between(null, null),
      now,
      newId: () => TASK.value,
    }),
    currentRunId: RUN,
  });

const ANSWERED = 'https://linear.app/acme/issue/ENG-12#comment-1';

/** What the service does with a call. Only the last two leave Spotlight without an answer. */
export type Served =
  | 'answers'
  | 'refuses'
  | 'is silent, and did it'
  | 'is silent, and did nothing';

export const TOOK_EFFECT = {
  kind: 'took-effect',
  output: ANSWERED,
} as const satisfies ToolReconciliation;

export const servedAs = async (served: Served): Promise<ToolCallResultDto> => {
  switch (served) {
    case 'answers':
      return { outcome: 'answered', output: ANSWERED };
    case 'refuses':
      return {
        outcome: 'failed',
        failure: { blocked: false, mayHaveTakenEffect: false, reason: 'down' },
      };
    case 'is silent, and did it':
      return {
        outcome: 'failed',
        failure: { blocked: false, mayHaveTakenEffect: true, reason: 'down' },
      };
    // Spotlight cannot tell this one from the one before: it fails another way only to check both.
    case 'is silent, and did nothing':
      throw new UpstreamError('Linear', 'down', 502);
  }
};

interface RunWorld {
  readonly isolated?: boolean;
  readonly now: () => Date;
  readonly tool: () => Partial<ResolvedTool> & Pick<ResolvedTool, 'call'>;
  readonly hook?: () => Promise<HookDecision>;
  /** Whether the run still holds its runner as the handler asks again. */
  readonly holds?: () => boolean;
}

interface RunOfCalls {
  readonly effects: InMemoryEffects;
  /** The uses that the outbox got. */
  readonly recorded: readonly ToolUsed[];
  /** The inputs that a hook was asked about, for the tool and the task of the run. */
  readonly hooked: readonly Readonly<Record<string, unknown>>[];
  task(): Task;
  change(to: (task: Task) => Task): void;
  call(body: string): Promise<string>;
  /** Alice answers the last question on the task. */
  answer(
    decided?: 'approved' | 'dismissed',
    edits?: Readonly<Record<string, string>>,
  ): void;
}

/** One run of a task that has the tool enabled, and what became of its calls. */
export const runWithTool = (world: RunWorld): RunOfCalls => {
  const { now } = world;
  const isolated = world.isolated ?? false;
  const effects = new InMemoryEffects(now);
  const recorded: ToolUsed[] = [];
  const hooked: Readonly<Record<string, unknown>>[] = [];
  let task = workedTask(now());
  const run: LeasedRunFacts = leasedRun({
    requester: isolated
      ? {
          owner: 'replays',
          kind: 'replay',
          id: 'replay_1',
          token: '1',
          team: TEAM.value,
        }
      : WorkRequesters.task(TASK, TaskRevision.of(0), TEAM),
    policy: isolated
      ? {
          holdsTurn: false,
          gated: false,
          actsBeyondItself: false,
          asks: 'recorded',
          listed: false,
          exclusive: false,
          waitsOutHolds: false,
        }
      : WorkRequesters.taskPolicy,
    manifest: [COMMENT.value],
    pins: [],
  });
  const clock = { now, sleep: async () => {} };
  let uses = 0;
  const isOurs = (runId: RunId, runner: RunnerId): boolean =>
    runId.equals(RUN) && runner.value === RUNNER;
  const leased = async (runId: RunId, runner: RunnerId) => {
    if (!isOurs(runId, runner)) {
      throw new Error('the call is of another run or runner');
    }

    return run;
  };
  const handler = new UseToolHandler(
    runWorksOver(
      {
        leaseOf: leased,
        leasedBy: leased,
        claimedBy: async (runId, runner) => isOurs(runId, runner),
        isStillOn: async (runId, attempt, runner) =>
          isOurs(runId, runner) &&
          attempt === run.attempt &&
          (world.holds?.() ?? true),
      },
      partial<TaskRepository>({
        find: async (id) => (id.equals(TASK) ? task : null),
        // As the database does: a task that changed since it was read is not saved.
        save: async (saved: Task) => {
          if (saved.version !== task.version) {
            throw new TaskVersionConflictError(saved.id.value);
          }
          task = Task.rehydrate({ ...saved, version: saved.version + 1 });
        },
      }),
      partial<ChatRepository>({}),
      partial<LineMapsPort>({
        findByStation: async (id) => (id.equals(STATION) ? LINE : null),
      }),
      dispatchesOf(
        isolated
          ? aTrialDispatch(RUN, RunId.of('run_0'), TASK, STATION)
          : aTaskDispatch(RUN, TASK, STATION),
      ),
      clock,
    ),
    new ToolSources(
      partial<BuiltInTools>({}),
      {
        resolve: async (tool, context, forRun, runnerId) =>
          tool.equals(COMMENT) &&
          context.runId.equals(RUN) &&
          forRun === run &&
          runnerId === RUNNER
            ? {
                declared: commentTool(false, null),
                actingAs: null,
                missing: null,
                personRule: null,
                defaultFor: () => undefined,
                effectKey: () => null,
                ...world.tool(),
              }
            : null,
      },
      partial<RunCatalog>({}),
    ),
    partial<TaskViewsPort>({
      of: async (taskId, runId) =>
        taskId === TASK_VIEW.taskId && runId === TASK_VIEW.runId
          ? TASK_VIEW
          : null,
    }),
    partial<LifecycleHooksPort>({
      before: async (task, event) => {
        if (
          task === TASK_VIEW &&
          event.on === 'tool.using' &&
          event.tool === COMMENT.value
        ) {
          hooked.push(event.inputs);
        }

        return (await world.hook?.()) ?? { kind: 'allowed' };
      },
    }),
    { generate: () => `use_${(uses += 1)}` },
    {
      record: async (use) => {
        recorded.push(use.used);
      },
      purgeBefore: async () => 0,
    },
    clock,
    effects,
  );

  return {
    effects,
    recorded,
    hooked,
    task: () => task,
    change: (to: (task: Task) => Task) => {
      task = to(task);
    },
    answer: (decided, edits) => {
      task = task.answerAs(
        {
          person: ALICE,
          team: TeamStanding.of({
            seesTeam: true,
            actsOnTeam: true,
            memberOfTeam: true,
          }),
          actors: everybodyActs,
        },
        NotePosition.of(task.notes.length - 1),
        {
          line: null,
          body: TaskNoteBody.of('Let me see.'),
          at: now(),
          voice: Voice.person(ALICE),
        },
        decided,
        edits,
      );
    },
    call: (body: string): Promise<string> =>
      handler
        .execute(new UseToolCommand(RUN.value, RUNNER, COMMENT.value, { body }))
        .then(
          ({ output }) => (output === ANSWERED ? 'answered' : 'other'),
          outcomeOf,
        ),
  };
};

// The refusals that a run tells apart, by the words that name them.
const REFUSALS = {
  'already used': 'used with other inputs',
  "needs a person's approval": 'waits for approval',
  'asks no person': 'asks no person',
  'nothing beyond its own result': 'kept to itself',
  'once they connect': 'waits for a connection',
  'blocks it': 'blocked by the person',
  'hook stopped': 'denied by a hook',
  'hooks are down': 'the hooks are down',
  dismissed: 'dismissed',
  down: 'failed',
  attempt: 'lost its runner',
} as const;

/** What the outbox got of a use, in a word: how it ended, with which text and what answer. */
export const usedAs = (use: ToolUsed): string =>
  [
    use.failed ? 'failed' : 'answered',
    use.inputs.requiredText(use.tool, 'body'),
    use.output.answer === ANSWERED ? 'with the answer' : 'with no answer',
  ].join(', ');

const outcomeOf = (error: unknown): string => {
  if (error instanceof ToolMayHaveTakenEffectError) {
    return 'may have taken effect';
  }

  const says = error instanceof Error ? error.message : String(error);

  return (
    Object.entries(REFUSALS).find(([words]) => says.includes(words))?.[1] ??
    says
  );
};
