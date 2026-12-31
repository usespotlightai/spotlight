import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { recordingRuns } from '@work/application/ports/runs.fake-spec';
import type { BriefingContext } from '@work/application/ports/team-memories.port';
import type { TraceParentPort } from '@work/application/ports/trace-parent.port';
import { ChatToolExtensions } from '@work/application/services/chat-tool-extensions.service';
import { DispatchChat } from '@work/application/services/dispatch-chat.service';
import { namedAgentsOf } from '@work/application/services/named-agents.fake-spec';
import type { OrderedRun } from '@work/application/services/ordered-run';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { builtInToolsForChat } from '@work/domain/value-objects/built-in-tools';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import {
  lineMapOf,
  type RepositorySpec,
  repositoryOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { SessionSize } from '@work/domain/value-objects/session-size.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-23T09:00:00.000Z');
const API = Repository.of('acme/api');

const ends = (key: string, kind: 'backlog' | 'completed', position: number) =>
  stationOf({
    id: StationId.of(`${key}-${kind}`),
    key: StationKey.of(kind),
    name: StationName.of(kind),
    position,
    color: '#a3a8b0',
    kind,
  });

const line = (
  key: string,
  repositories: readonly (Repository | RepositorySpec)[],
  runners: string[],
) =>
  lineMapOf({
    id: LineId.of(key),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of(key),
    name: LineName.of(key),
    repositories: repositories.map((each) =>
      'setup' in each ? each : repositoryOf(each),
    ),
    placement: RunnerPlacement.of(runners).keeping(
      WorkingCopyRequirement.spotlight(),
    ),
    stations: [ends(key, 'backlog', 0), ends(key, 'completed', 1)],
  });

const chatIn = (repositories: Repository[]) =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_1'),
    harness: HarnessId.of('claude-code'),
    repositories,
    body: ChatMessageBody.of('Plan the retries.'),
    now: NOW,
    newId: () => 'chat_1',
  });

const briefedAt: BriefingContext[] = [];
let memoryFails = false;

interface Ordering {
  readonly run: RunOrderContract;
  readonly ordered: OrderedRun;
}

const dispatching = (
  over: {
    launches?: boolean;
    onNoLine?: WorkingCopyRequirement;
    lines?: readonly LineMap[];
  } = {},
): {
  dispatch: DispatchChat;
  enqueue: (
    chat: Chat,
    runId: RunId,
    handed: readonly MessagePosition[],
  ) => Promise<Ordering | null>;
} => {
  const runs = recordingRuns();
  const dispatch = new DispatchChat(
    { generate: () => 'id' },
    partial<HarnessLaunchPort>({
      commandFor: () =>
        (over.launches ?? true)
          ? { executable: 'claude-agent-acp', args: [] }
          : null,
    }),
    partial<TraceParentPort>({ forChat: () => '00-trace-span-01' }),
    partial<TeamDirectoryPort>({ find: async () => null }),
    partial<LineMapsPort>({
      ofTeam: async () =>
        over.lines ?? [
          line('api', [API], ['vpc-internal']),
          line('web', [Repository.of('acme/web')], ['gpu']),
        ],
    }),
    partial<WorkingCopyStoresPort>({
      ofWorkspace: async () =>
        over.onNoLine ?? WorkingCopyRequirement.spotlight(),
    }),
    { now: () => NOW, sleep: async () => {} },
    {
      forBriefing: async (place: BriefingContext) => {
        briefedAt.push(place);
        if (memoryFails) {
          throw new Error('memory is down');
        }
        return {
          briefed: [
            {
              id: 'memory_1',
              key: 'memory-3',
              body: 'Name branches after the ticket.',
            },
          ],
          omitted: [{ id: 'memory_2', key: 'memory-4' }],
          folder: {
            path: '.spotlight/memory',
            guide: '',
          },
        };
      },
    },
    {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
    { inSavepoint: (work) => work() },
    new ChatToolExtensions(
      partial<ChatRepository>({
        find: async () => null,
      }),
    ),
    namedAgentsOf({ lines: over.lines }),
  );

  return {
    dispatch,
    enqueue: async (chat, runId, handed) => {
      const ordered = await dispatch.ordered(chat, runId, handed);

      if (!ordered) {
        return null;
      }

      await runs.enqueue(ordered.order);

      const order = firstOf(runs.enqueue.mock.calls[0] ?? []);

      return order ? { run: order, ordered } : null;
    },
  };
};

const orderedFor = async (chat: Chat): Promise<Ordering> => {
  const ordering = await dispatching().enqueue(chat, RunId.of('run_1'), [
    MessagePosition.of(0),
  ]);

  if (!ordering) {
    throw new Error('the chat ordered no run');
  }

  return ordering;
};

const enqueued = async (chat: Chat): Promise<RunOrderContract> =>
  (await orderedFor(chat)).run;

const placementOf = (order: RunOrderContract): RunnerPlacement =>
  RunnerPlacement.ofLabelGroups(order.placement.labelGroups);

const dispatched = (chat: Chat, runId: RunId) => {
  const assigned = chat.assignRun(runId, NOW);
  const event = assigned
    .pullEvents()
    .find((each): each is ChatRunAssigned => each instanceof ChatRunAssigned);

  if (!event) {
    throw new Error('expected the chat to have assigned a run');
  }

  return { chat: assigned, handed: event.acknowledged };
};

describe('DispatchChat', () => {
  it('places a chat run where the lines working in its repositories run', async () => {
    const run = await enqueued(chatIn([API]));

    expect(placementOf(run).matches(RunnerOffer.of(['vpc-internal']))).toBe(
      true,
    );
    expect(placementOf(run).matches(RunnerOffer.of(['gpu']))).toBe(false);
    expect(run.placement.storeFollows).toBeNull();
  });

  it('runs a chat in the image of the oldest line, without the setup of a newer line in another image', async () => {
    const ordering = await dispatching({
      lines: [
        line(
          'delivery',
          [repositoryOf(API, { image: RunnerImage.of('node:22') })],
          [],
        ),
        line(
          'trial',
          [
            repositoryOf(API, {
              image: RunnerImage.of('python:3'),
              setup: 'uv sync',
            }),
          ],
          [],
        ),
      ],
    }).enqueue(chatIn([API]), RunId.of('run_1'), [MessagePosition.of(0)]);

    expect(ordering?.run.placement.image).toBe('node:22');
    expect(
      ordering?.run.spec.checkouts?.map((each) => each.setup ?? null),
    ).toEqual([null]);
  });

  it('places a chat run on no line on any runner that keeps the working copies of work on no line where the workspace says', async () => {
    const inPando = WorkingCopyRequirement.in(
      WorkingCopyStoreName.of('pando-eu'),
    );
    const ordering = await dispatching({ onNoLine: inPando }).enqueue(
      chatIn([]),
      RunId.of('run_1'),
      [MessagePosition.of(0)],
    );

    expect(ordering?.run.placement).toEqual({
      labelGroups: [],
      image: null,
      workingCopies: { kind: 'store', store: 'pando-eu' },
      storeFollows: 'workspace',
    });
  });

  it('briefs a resumed chat with what a run that ended without a session was handed', async () => {
    const resumed = chatIn([API])
      .assignRun(RunId.of('run_1'), NOW)
      .runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: NOW,
      })
      .chat.addMessage({
        by: UserId.of('user_1'),
        body: ChatMessageBody.of('Split it.'),
        at: NOW,
      });

    resumed.pullEvents();

    const first = dispatched(resumed, RunId.of('run_2'));
    const stuck = dispatching({ launches: false });
    expect(
      await stuck.dispatch.ordered(first.chat, RunId.of('run_2'), first.handed),
    ).toBeNull();

    const again = dispatched(
      first.chat.runEndedWithoutSession(RunId.of('run_2')).addMessage({
        by: UserId.of('user_1'),
        body: ChatMessageBody.of('Then the docs.'),
        at: NOW,
      }),
      RunId.of('run_3'),
    );
    const ordering = await dispatching().enqueue(
      again.chat,
      RunId.of('run_3'),
      again.handed,
    );

    expect(ordering?.run.spec.resume.followUp).toBe(
      'Message 1, Wednesday, 23 September 2026 at 09:00 (UTC)\n\nSplit it.\n\nMessage 2, Wednesday, 23 September 2026 at 09:00 (UTC)\n\nThen the docs.',
    );
    expect(ordering?.run.spec.briefing).toMatch(/^You are working together/);
    expect(ordering?.run.spec.briefing).toContain('Then the docs.');
  });

  it('briefs a fresh chat with the team-wide memories, and records them on its run', async () => {
    briefedAt.length = 0;
    const { run, ordered } = await orderedFor(chatIn([API]));

    expect(briefedAt[0]).toMatchObject({ lineId: null, stationId: null });
    expect(ordered.briefedMemories.value).toEqual({
      briefed: [{ id: 'memory_1', key: 'memory-3' }],
      omitted: [{ id: 'memory_2', key: 'memory-4' }],
    });
    expect(run.spec.briefing).not.toContain('memory-4');
    expect(run.spec.briefing).toContain('memory-3');
  });

  it('still starts a chat, told nothing remembered, when memory cannot be read', async () => {
    memoryFails = true;
    const { run, ordered } = await orderedFor(chatIn([API]));
    memoryFails = false;

    expect(ordered.briefedMemories.value).toEqual({ briefed: [], omitted: [] });
    expect(run.spec.briefing).not.toContain('What the team has learned');
  });

  it.each([
    ['only looks back, as a person can still join it', 'internal', true],
    ['follows text from outside', 'external', false],
  ] as const)(
    'offers writing tools or not to a run that %s',
    async (_which, trust, offered) => {
      const chat = chatIn([API])
        .assignRun(RunId.of('run_1'), NOW)
        .runEnded(RunId.of('run_1'), {
          session: HarnessSession.of('session_1'),
          claimedBy: null,
          lastWordsAt: null,
          endedAt: NOW,
        })
        .chat.woken(
          ChatWakeUp.of({
            reference: 'wake_1',
            trust,
            causes: [
              {
                kind: 'team-task-ended',
                subject: 'Remove the old login',
                instruction: null,
                late: false,
                happened: null,
              },
            ],
          }),
          NOW,
        );
      const { chat: woken, handed } = dispatched(chat, RunId.of('run_2'));
      const ordering = await dispatching().enqueue(
        woken,
        RunId.of('run_2'),
        handed,
      );
      const writing = builtInToolsForChat().filter(
        ({ declared }) => woken.toolRefusal(declared) !== null,
      );
      const names = ordering?.run.spec.manifest?.map((each) => each.name);

      expect(writing.length).toBeGreaterThan(0);
      expect(
        writing.every(({ declared }) => names?.includes(declared.tool.value)),
      ).toBe(offered);
    },
  );

  it.each([
    ['a thread for something outside', null, true],
    [
      'the thread of a question',
      TaskQuestion.of(TaskId.of('task_1'), NotePosition.of(0)),
      false,
    ],
  ])('summarizes a full session of %s: %s', async (_, question, summarizes) => {
    const run = RunId.of('run_1');
    const full = Chat.openThread({
      id: ChatId.of('chat_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      agent: AgentId.of('agent_juno'),
      question,
      title: ChatTitle.of('Which table?'),
      now: NOW,
    })
      .woken(
        ChatWakeUp.of({
          reference: 'wake_1',
          trust: 'internal',
          causes: [
            {
              kind: 'task-asked',
              subject: 'Fix the login',
              instruction: null,
              late: false,
              happened: null,
            },
          ],
        }),
        NOW,
      )
      .assignRun(
        run,
        NOW,
        ChatSetup.of({
          harness: HarnessId.of('claude-code'),
          model: null,
          effort: null,
          repositories: [],
        }),
      )
      .runEnded(run, {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: NOW,
      })
      .chat.recordSessionSize(run, SessionSize.of(190_000, 200_000));
    const { dispatch } = dispatching();

    expect((await dispatch.renewed(full)).purpose === 'summarizing').toBe(
      summarizes,
    );
    expect(
      (await dispatch.renewedUnlessQuiet(full)).purpose === 'summarizing',
    ).toBe(summarizes);
  });
});
