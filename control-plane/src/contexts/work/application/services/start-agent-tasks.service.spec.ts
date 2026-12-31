import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { AttachmentCopies } from '@work/application/services/attachment-copies';
import { ChatTaskProposer } from '@work/application/services/chat-task-proposer';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { ProposalRequests } from '@work/application/services/proposal-request';
import { StartAgentTasks } from '@work/application/services/start-agent-tasks.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  LINE,
  PEOPLE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import {
  approvedGoal,
  proposedGoal,
} from '@work/domain/aggregates/goals.fake-spec';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { TaskPolicy } from '@work/domain/services/agent-initiative';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import {
  ChatWakeUp,
  type WakeUpCause,
} from '@work/domain/value-objects/chat-wake-up.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { describe, expect, it } from 'vitest';

const JUNO = AgentId.of('agent_juno');
const RUN = RunId.of('run_1');
const NAMES = new Map([
  [PEOPLE.leon.value, 'Leon Liang'],
  [PEOPLE.maya.value, 'Maya Ito'],
]);

const greeted = () =>
  Chat.openMain({
    workspaceId: LINE.workspaceId,
    teamId: TEAM_ID,
    agent: JUNO,
    title: ChatTitle.of('Juno'),
    now: START,
    newId: () => 'chat_1',
  });

const running = (chat: Chat, run = RUN) =>
  chat.assignRun(
    run,
    START,
    ChatSetup.of({
      harness: HarnessId.of('claude-code'),
      model: null,
      effort: null,
      repositories: [],
    }),
  );

const main = () => {
  const run = RunId.of('run_0');

  return running(greeted(), run).runEnded(run, {
    session: HarnessSession.of('session_1'),
    claimedBy: null,
    lastWordsAt: null,
    endedAt: START,
  }).chat;
};

const askedBy = (...people: readonly (typeof PEOPLE)['leon'][]) =>
  running(
    people.reduce(
      (chat, by) =>
        chat.addMessage({
          by,
          body: ChatMessageBody.of('Fix the login'),
          at: START,
        }),
      main(),
    ),
  );

const woken = (
  trust: 'internal' | 'external' = 'internal',
  kind: WakeUpCause['kind'] = 'routine',
) =>
  running(
    main().woken(
      ChatWakeUp.of({
        reference: 'wake_1',
        trust,
        causes: [
          {
            kind,
            subject: 'Check main',
            instruction: null,
            late: false,
            happened: null,
          },
        ],
      }),
      START,
    ),
  );

const startIn = async (
  initial: Chat,
  over: {
    readonly policy?: Partial<TaskPolicy>;
    readonly open?: number;
    readonly named?: string;
    readonly goal?: Goal;
    readonly spent?: number;
  } = {},
) => {
  let stored = initial;
  const chats = partial<ChatRepository>({
    find: async () => stored,
    mainOf: async () => stored,
    save: async (chat: Chat) => {
      stored = chat;
    },
  });
  const lines = partial<LineMapsPort>({ ofTeam: async () => [LINE] });
  const clock = { now: () => START, sleep: async () => {} };
  const service = new StartAgentTasks(
    chats,
    agentsOf([
      partial<TeamAgent>({
        id: JUNO,
        teamId: TEAM_ID,
        name: 'Juno',
        taskPolicy: {
          lineIds: [LINE.id],
          file: 'automatic',
          maxOpen: 3,
          ...over.policy,
        },
      }),
    ]),
    lines,
    partial<PersonReaderPort>({
      findMany: async (ids) =>
        new Map(
          ids.map((id) => [
            id.value,
            { id, name: NAMES.get(id.value) ?? '', image: null },
          ]),
        ),
    }),
    { ownOf: async () => ({ open: over.open ?? 0, untouchedInARow: 0 }) },
    new ChatTaskProposer(
      chats,
      lines,
      partial<TaskRepository>({ blockersAmong: async () => [] }),
      partial<AttachmentCopies>({ copy: async () => [] }),
      clock,
      { inTransaction: (work) => work() },
    ),
    clock,
    { findUnchanging: async () => over.goal ?? null },
    {
      of: async () => ({
        tasks: [],
        spentDollars: over.spent ?? 0,
        unpricedRuns: 0,
        starting: 0,
      }),
    },
  );
  const started = await service.start(
    {
      kind: 'chat',
      runId: RUN,
      workspaceId: LINE.workspaceId,
      chatId: initial.id,
      teamId: TEAM_ID,
      requester: null,
      approver: null,
    },
    JUNO,
    ProposalRequests.of(
      Tool.of('start-task'),
      ToolInputs.of({
        line: LINE.key.value,
        station: 'implementation',
        title: 'Fix the login',
      }),
    ),
    over.named ?? null,
    over.goal?.id ?? null,
  );

  return {
    onlyProposed: started.onlyProposed,
    accepted: stored
      .pullEvents()
      .find((event) => event instanceof ProposalAccepted),
  };
};

describe('StartAgentTasks for a goal', () => {
  it('starts its tasks when nobody asked, whatever the team allows otherwise', async () => {
    const { accepted, onlyProposed } = await startIn(woken(), {
      policy: { file: 'propose', lineIds: [] },
      goal: approvedGoal(),
    });

    expect(onlyProposed).toBeNull();
    expect(accepted?.startedByAgent).toMatchObject({
      askedBy: PEOPLE.leon,
      onItsOwn: false,
      goal: GoalId.of('goal_1'),
    });
  });

  it('starts nothing before a person approved it, or beyond its budget', async () => {
    await expect(startIn(woken(), { goal: proposedGoal() })).rejects.toThrow(
      'Goal is not active',
    );
    await expect(
      startIn(woken(), { goal: approvedGoal(), spent: 50 }),
    ).rejects.toThrow('used up its budget');
  });

  it('does not know the goal of another agent', async () => {
    await expect(
      startIn(woken(), { goal: approvedGoal(AgentId.of('agent_other')) }),
    ).rejects.toThrow('not found');
  });

  it('starts none when text from outside woke it, and says how to propose it', async () => {
    await expect(
      startIn(woken('external'), { goal: approvedGoal() }),
    ).rejects.toThrow('Leave out --goal');
  });
});

describe('StartAgentTasks', () => {
  it('starts nothing for a run whose place another one took', async () => {
    const replaced = running(
      woken('external')
        .runEnded(RUN, {
          session: HarnessSession.of('session_1'),
          claimedBy: null,
          lastWordsAt: null,
          endedAt: START,
        })
        .chat.addMessage({
          by: PEOPLE.maya,
          body: ChatMessageBody.of('Go on'),
          at: START,
        }),
      RunId.of('run_2'),
    );

    await expect(startIn(replaced)).rejects.toThrow('can propose tasks');
  });

  it('starts what one person asked for, and names them', async () => {
    const { accepted, onlyProposed } = await startIn(askedBy(PEOPLE.maya), {
      policy: { file: 'propose' },
    });

    expect(onlyProposed).toBeNull();
    expect(accepted).toMatchObject({
      acceptedBy: null,
      startedByAgent: { askedBy: PEOPLE.maya, onItsOwn: false },
    });
  });

  it('names nobody when several people wrote, unless the agent says who asked', async () => {
    const both = askedBy(PEOPLE.maya, PEOPLE.leon);

    expect((await startIn(both)).accepted?.startedByAgent?.askedBy).toBeNull();
    expect(
      (await startIn(both, { named: 'Leon' })).accepted?.startedByAgent
        ?.askedBy,
    ).toEqual(PEOPLE.leon);
  });

  it('takes only somebody whose message the run has read', async () => {
    await expect(
      startIn(askedBy(PEOPLE.maya), { named: 'Leon' }),
    ).rejects.toThrow(/Maya Ito/);
  });

  it('starts a task of its own within its limits', async () => {
    expect((await startIn(woken())).accepted?.startedByAgent).toMatchObject({
      askedBy: null,
      onItsOwn: true,
    });
  });

  it('has its limits also in its first run, that nobody asked for', async () => {
    const { accepted, onlyProposed } = await startIn(running(greeted()), {
      policy: { file: 'propose' },
    });

    expect(accepted).toBeUndefined();
    expect(onlyProposed).toBe('only-proposes');
  });

  it('only proposes in a run that started from outside', async () => {
    const { accepted, onlyProposed } = await startIn(woken('external'));

    expect(accepted).toBeUndefined();
    expect(onlyProposed).toBe('woken-from-outside');
  });

  it('only proposes a task of its own beyond its limits', async () => {
    const proposing = await startIn(woken(), { policy: { file: 'propose' } });
    const full = await startIn(woken(), { open: 3 });

    expect(proposing.accepted).toBeUndefined();
    expect(proposing.onlyProposed).toBe('only-proposes');
    expect(full.accepted).toBeUndefined();
    expect(full.onlyProposed).toBe('enough-open');
  });

  it('only proposes what it finds when it looks back at a task, whatever its team allows', async () => {
    const { accepted, onlyProposed } = await startIn(
      woken('internal', 'team-task-ended'),
    );

    expect(onlyProposed).toBe('only-looks-back');
    expect(accepted).toBeUndefined();
  });
});
