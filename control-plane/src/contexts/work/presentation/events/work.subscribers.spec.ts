import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import {
  AGENT_DELETED,
  type AgentDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-deleted.integration-event';
import {
  AGENT_REST_ENDED,
  type AgentRestEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-rest-ended.integration-event';
import {
  CONFIGURATION_CHANGED_AS_CODE,
  type ConfigurationChangedAsCodeIntegrationEvent,
} from '@shared-kernel/application/integration-events/configuration-changed-as-code.integration-event';
import {
  PULL_REQUEST_REOPENED,
  type PullRequestReopenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-reopened.integration-event';
import {
  PULL_REQUEST_UPDATED,
  type PullRequestUpdatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-updated.integration-event';
import { RUN_ENDED } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import {
  RUN_SUSPENDED,
  type RunSuspendedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-suspended.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { requestedBy } from '@work/application/ports/runs.fake-spec';
import { AgentChats } from '@work/application/services/agent-chats.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatResolved } from '@work/domain/events/chat-resolved.event';
import { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import { ChatWakeUpMissed } from '@work/domain/events/chat-wake-up-missed.event';
import { TaskAnswered } from '@work/domain/events/task-answered.event';
import { TaskCompleted } from '@work/domain/events/task-completed.event';
import { TaskReopened } from '@work/domain/events/task-reopened.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { workSubscribers } from '@work/presentation/events/work.subscribers';
import { describe, expect, it, vi } from 'vitest';

type Reactions = Parameters<typeof workSubscribers>[0];

describe('workSubscribers', () => {
  it('reconciles the setup lists of a workspace whose configuration changed as code', async () => {
    const forWorkspace = vi.fn(async () => undefined);
    const reconciling = workSubscribers(
      partial<Reactions>({
        setup: partial<Reactions['setup']>({ forWorkspace }),
      }),
    ).find(
      (each) => each.name === 'work.reconcile-setup-on-configuration-as-code',
    );
    const changed: ConfigurationChangedAsCodeIntegrationEvent = {
      kind: CONFIGURATION_CHANGED_AS_CODE,
      workspaceId: 'ws_1',
    };

    await reconciling?.handle(changed, anOutboxRecord());

    expect(reconciling?.kinds).toEqual([CONFIGURATION_CHANGED_AS_CODE]);
    expect(forWorkspace).toHaveBeenCalledWith(WorkspaceId.of('ws_1'));
  });

  it('passes on the tasks of an agent that is deleted, each on its own', async () => {
    const passOn = vi.fn(async () => undefined);
    const passing = workSubscribers(
      partial<Reactions>({
        leftTasks: partial<Reactions['leftTasks']>({ passOn }),
      }),
    ).find((each) => each.name === 'work.pass-on-tasks-of-deleted-agent');
    const deleted = partial<AgentDeletedIntegrationEvent>({
      kind: AGENT_DELETED,
      agentId: 'agent_milo',
    });

    await passing?.handle(deleted, anOutboxRecord());

    expect(passing?.kinds).toEqual([AGENT_DELETED]);
    expect(passing?.callsOut).toBe(true);
    expect(passOn).toHaveBeenCalledWith(AgentId.of('agent_milo'));
  });

  it('hears of a task that finished and one that reopened with the same handler', async () => {
    const taskSandbox = { onFinishedOrReopened: vi.fn(async () => {}) };
    const retiring = workSubscribers(
      partial<Reactions>({
        taskSandbox: partial<Reactions['taskSandbox']>(taskSandbox),
      }),
    ).find((each) => each.name === 'work.retire-sandbox-of-finished-task');
    const reopened = new TaskReopened(
      TaskId.of('task_1'),
      WorkspaceId.of('ws_1'),
    );

    await retiring?.handle(reopened, anOutboxRecord());

    expect(retiring?.kinds).toEqual(['task.finished', 'task.reopened']);
    expect(taskSandbox.onFinishedOrReopened).toHaveBeenCalledWith(reopened);
  });

  it('settles the sandbox of a chat when it is resolved or reopened, when its run ends and when it is deleted', async () => {
    const chatSandbox = { on: vi.fn(async () => {}) };
    const retiring = workSubscribers(
      partial<Reactions>({
        chatSandbox: partial<Reactions['chatSandbox']>(chatSandbox),
      }),
    ).find((each) => each.name === 'work.retire-sandbox-of-resolved-chat');
    const resolved = new ChatResolved(
      ChatId.of('chat_1'),
      WorkspaceId.of('ws_1'),
      UserId.of('user_1'),
      new Date('2026-11-26T10:00:00.000Z'),
    );

    await retiring?.handle(resolved, anOutboxRecord());

    expect(retiring?.kinds).toEqual([
      'chat.resolved',
      'chat.reopened',
      'chat.run-ended',
      'chat.run-not-started',
      'chat.deleted',
    ]);
    expect(chatSandbox.on).toHaveBeenCalledWith(resolved);
  });

  it('tells the channel of a chat when its run ends or could not start', async () => {
    const onChatRunEnded = vi.fn(async () => undefined);
    const telling = workSubscribers(
      partial<Reactions>({
        channel: partial<Reactions['channel']>({ onChatRunEnded }),
      }),
    ).find((each) => each.name === 'work.notify-channel.run-ended');
    const ended = new ChatRunEnded(
      ChatId.of('chat_1'),
      WorkspaceId.of('ws_1'),
      UserId.of('user_1'),
      RunId.of('run_1'),
      false,
    );

    await telling?.handle(ended, anOutboxRecord());

    expect(telling?.kinds).toEqual(['chat.run-ended', 'chat.run-not-started']);
    expect(onChatRunEnded).toHaveBeenCalledWith(ended);
  });

  it('wakes an agent once for what ended while it rested, when somebody raises its ceiling', async () => {
    const at = new Date('2026-12-27T09:00:00.000Z');
    const run = RunId.of('run_hello');
    const main = Chat.openMain({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      agent: AgentId.of('agent_juno'),
      title: ChatTitle.of('Juno'),
      now: at,
      newId: () => 'chat_1',
    })
      .assignRun(
        run,
        at,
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
        lastWordsAt: at,
        endedAt: at,
      })
      .chat.heardEnding(
        TaskEnding.of({
          task: TaskId.of('task_1'),
          title: TaskTitle.of('Fix the icons'),
          state: 'completed',
          pullRequests: [],
        }),
        at,
      );
    const request = vi.fn<WakeUpsPort['request']>(async () => 'waiting');
    const raised: AgentRestEndedIntegrationEvent = {
      kind: AGENT_REST_ENDED,
      agentId: 'agent_juno',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      at: at.toISOString(),
    };
    const hearing = workSubscribers(
      partial<Reactions>({
        agentChats: new AgentChats(
          partial<ChatRepository>({
            idsOwedWakeUpBy: async () => [],
            mainOf: async () => main,
          }),
          partial<ConstructorParameters<typeof AgentChats>[1]>({}),
          { generate: () => 'chat_2' },
          { now: () => at, sleep: async () => {} },
          { inTransaction: (work) => work() },
          { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
          {
            exists: async () => true,
            nameOf: async () => 'Juno',
            isPaused: async () => false,
          },
          partial<PersonReaderPort>({}),
          partial<WakeUpsPort>({ request }),
        ),
        agentInbox: partial<Reactions['agentInbox']>({
          restsNoMore: async () => {},
        }),
      }),
    ).filter((each) => each.kinds.includes(raised.kind));

    for (const each of hearing) {
      await each.handle(raised, anOutboxRecord());
    }

    expect(request.mock.calls.map(([asked]) => asked.cause.kind)).toEqual([
      'resumed',
    ]);
  });

  it('asks again for a wake-up that an agent missed, outside the transaction', async () => {
    const missedWakeUp = vi.fn(async () => {});
    const missed = new ChatWakeUpMissed(
      ChatId.of('chat_1'),
      WorkspaceId.of('ws_1'),
      new Date('2026-12-27T09:00:00.000Z'),
    );
    const hearing = workSubscribers(
      partial<Reactions>({
        agentChats: partial<Reactions['agentChats']>({ missedWakeUp }),
      }),
    ).filter((each) => each.kinds.includes(missed.kind));

    for (const each of hearing) {
      await each.handle(missed, anOutboxRecord());
    }

    expect(missedWakeUp).toHaveBeenCalledExactlyOnceWith(missed);
    expect(hearing.map((each) => each.callsOut)).toEqual([true]);
  });

  it('starts the tasks blocked by a task when it is completed, and not when it only finished at the end of its line', async () => {
    const onCompleted = vi.fn(async () => undefined);
    const subscribers = workSubscribers(
      partial<Reactions>({
        blockedTasks: partial<Reactions['blockedTasks']>({ onCompleted }),
      }),
    );
    const starting = subscribers.find(
      (each) => each.name === 'work.start-tasks-blocked-by-completed-task',
    );
    const completed = new TaskCompleted(
      TaskId.of('task_1'),
      WorkspaceId.of('ws_1'),
      StationId.of('station_completed'),
      new Date('2026-11-28T09:00:00.000Z'),
    );

    await starting?.handle(completed, anOutboxRecord());

    expect(starting?.kinds).toEqual(['task.completed']);
    expect(onCompleted).toHaveBeenCalledWith(completed);
    expect(
      subscribers
        .filter((each) => each.kinds.includes('task.finished'))
        .map((each) => each.name)
        .filter((name) => name.includes('blocked')),
    ).toEqual([]);
  });

  it('takes up the run a person answered, whichever way the answer came', async () => {
    const on = vi.fn(async () => {});
    const taking = workSubscribers(
      partial<Reactions>({
        answeredRuns: partial<Reactions['answeredRuns']>({ on }),
      }),
    ).find((each) => each.name === 'work.take-up-the-run-a-person-answered');
    const answered = new TaskAnswered(
      TaskId.of('task_1'),
      WorkspaceId.of('ws_1'),
      RunId.of('run_1'),
      null,
      new Date('2026-09-29T09:00:00.000Z'),
    );

    await taking?.handle(answered, anOutboxRecord());

    expect(taking?.kinds).toEqual(['task.answered']);
    expect(taking?.callsOut).toBe(true);
    expect(on).toHaveBeenCalledWith(answered);
  });

  it('decides the turn of a run that suspended, outside the transaction that suspended it', async () => {
    const take = vi.fn(async () => {});
    const taking = workSubscribers(
      partial<Reactions>({
        turns: partial<Reactions['turns']>({ take }),
      }),
    ).find((each) => each.name === 'work.take-turn');
    const suspended: RunSuspendedIntegrationEvent = {
      kind: RUN_SUSPENDED,
      runId: 'run_1',
      workspaceId: 'ws_1',
      requester: requestedBy.task('task_1', 0),
      attempt: 2,
      at: '2026-11-07T10:00:00.000Z',
    };

    await taking?.handle(suspended, anOutboxRecord());

    expect(taking?.kinds).toEqual(['runs.run-suspended.v1']);
    expect(taking?.callsOut).toBe(true);
    expect(take).toHaveBeenCalledWith(RunId.of('run_1'), 2);
  });

  it('hands over the task of a run that ended outside the transaction that ended it, since it may read checks from GitHub', () => {
    const handing = workSubscribers(
      partial<Reactions>({
        handOver: partial<Reactions['handOver']>({}),
      }),
    ).find((each) => each.name === 'work.hand-over');

    expect(handing?.kinds).toEqual([RUN_ENDED]);
    expect(handing?.callsOut).toBe(true);
  });

  it('hands each update of a pull request, with its branch and whether it is open, to the task pull requests', async () => {
    const updated = vi.fn(async () => {});
    const tracking = workSubscribers(
      partial<Reactions>({
        taskPullRequests: partial<Reactions['taskPullRequests']>({ updated }),
      }),
    ).find((each) => each.name === 'work.track-pull-request-from-task-branch');
    const updateOf = (
      state: PullRequestUpdatedIntegrationEvent['state'],
      branch: string | null,
    ) =>
      partial<PullRequestUpdatedIntegrationEvent>({
        kind: PULL_REQUEST_UPDATED,
        workspaceId: 'ws_1',
        pullRequest: 'https://github.com/acme/api/pull/8',
        repository: 'acme/api',
        state,
        branch,
      });

    await tracking?.handle(
      updateOf('open', 'feat/retry-uploads-1a2b3c4d'),
      anOutboxRecord(),
    );
    await tracking?.handle(
      updateOf('closed', 'feat/retry-uploads-1a2b3c4d'),
      anOutboxRecord(),
    );
    await tracking?.handle(updateOf('open', null), anOutboxRecord());

    const url = PullRequestUrl.of('https://github.com/acme/api/pull/8');

    expect(tracking?.kinds).toEqual([PULL_REQUEST_UPDATED]);
    expect(updated.mock.calls).toEqual([
      [
        WorkspaceId.of('ws_1'),
        { url, open: true },
        'feat/retry-uploads-1a2b3c4d',
      ],
      [
        WorkspaceId.of('ws_1'),
        { url, open: false },
        'feat/retry-uploads-1a2b3c4d',
      ],
      [WorkspaceId.of('ws_1'), { url, open: true }, null],
    ]);
  });

  it('hands on when a pull request reopened, or that nobody said when', async () => {
    const reopened = vi.fn(async () => {});
    const reopening = workSubscribers(
      partial<Reactions>({
        taskPullRequests: partial<Reactions['taskPullRequests']>({ reopened }),
      }),
    ).find((each) => each.name === 'work.reopen-task-pull-request');
    const reopenedOn = (
      reopenedAt: string | null,
    ): PullRequestReopenedIntegrationEvent => ({
      kind: PULL_REQUEST_REOPENED,
      workspaceId: 'ws_1',
      pullRequest: 'https://github.com/acme/api/pull/8',
      repository: 'acme/api',
      gitHubId: 8,
      reopenedAt,
    });

    await reopening?.handle(
      reopenedOn('2026-11-11T11:00:00.000Z'),
      anOutboxRecord(),
    );
    await reopening?.handle(reopenedOn(null), anOutboxRecord());

    const url = PullRequestUrl.of('https://github.com/acme/api/pull/8');

    expect(reopened.mock.calls).toEqual([
      [WorkspaceId.of('ws_1'), url, new Date('2026-11-11T11:00:00.000Z')],
      [WorkspaceId.of('ws_1'), url, null],
    ]);
  });
});
