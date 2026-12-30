import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type {
  GoalProgress,
  GoalProgressPort,
} from '@work/application/ports/goal-progress.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { GoalBriefing } from '@work/application/rendering/goal-briefing';
import { AgentGoals } from '@work/application/services/agent-goals.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  LINE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import {
  approvedGoal,
  proposedGoal,
} from '@work/domain/aggregates/goals.fake-spec';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { describe, expect, it } from 'vitest';

const JUNO = AgentId.of('agent_juno');
const CHAT = ChatId.of('chat_1');
const NOTHING: GoalProgress = {
  tasks: [],
  spentDollars: 0,
  unpricedRuns: 0,
  starting: 0,
};

const goalsWith = (
  over: {
    readonly goal?: Goal;
    readonly scope?: ChatScope;
    readonly progress?: Partial<GoalProgress>;
  } = {},
) => {
  let stored: Goal | null = over.goal ?? null;
  const goals = new AgentGoals(
    partial<GoalRepository>({
      add: async (goal: Goal) => {
        stored = goal;
      },
      save: async (goal: Goal) => {
        stored = goal;
      },
      findUnchanging: async () => stored,
      openOf: async () => (stored ? [stored] : []),
    }),
    partial<GoalProgressPort>({
      of: async () => ({ ...NOTHING, ...over.progress }),
    }),
    partial<ChatRepository>({
      findUnchanging: async () =>
        partial<Chat>({
          id: CHAT,
          workspaceId: LINE.workspaceId,
          scope: over.scope ?? ChatScope.main(JUNO),
        }),
    }),
    partial<LineMapsPort>({ ofTeam: async () => [LINE] }),
    { inTransaction: (work) => work() },
    { generate: () => 'goal_1' },
    { now: () => START, sleep: async () => {} },
  );

  return { goals, stored: () => stored };
};

const proposal = (over: { lines?: string[]; budget?: number } = {}) => ({
  agentId: JUNO,
  teamId: TEAM_ID,
  chatId: CHAT,
  runId: RunId.of('run_1'),
  title: 'Fix sign-in',
  plan: 'First the login.',
  terms: {
    doneWhen: 'Nobody is locked out.',
    lines: over.lines ?? [LINE.key.value],
    budget: over.budget ?? 50,
  },
});

describe('AgentGoals', () => {
  it('proposes a goal in the team chat, for the lines by their keys', async () => {
    const { goals, stored } = goalsWith();

    await goals.propose(proposal());

    expect(stored()?.state).toBe('proposed');
    expect(stored()?.terms.covers(LINE.id)).toBe(true);
  });

  it('proposes none in a private chat, as the whole team pays for it', async () => {
    const { goals, stored } = goalsWith({
      scope: ChatScope.private(JUNO),
    });

    await expect(goals.propose(proposal())).rejects.toThrow('team chat');
    expect(stored()).toBeNull();
  });

  it('names the lines that exist when the agent names another', async () => {
    await expect(
      goalsWith().goals.propose(proposal({ lines: ['nope'] })),
    ).rejects.toThrow(LINE.key.value);
  });

  it('refuses a budget that is no number of dollars', async () => {
    await expect(
      goalsWith().goals.propose(proposal({ budget: Number.NaN })),
    ).rejects.toThrow(/budget/i);
  });

  it('changes the plan at once, and asks a person for a larger budget', async () => {
    const { goals, stored } = goalsWith({ goal: approvedGoal() });

    await goals.change(JUNO, 'goal_1', {
      plan: 'First the session.',
      terms: { budget: 80 },
    });

    expect(stored()?.plan.value).toBe('First the session.');
    expect(stored()?.terms.budget.dollars).toBe(50);
    expect(stored()?.wantedTerms?.budget.dollars).toBe(80);
  });

  it('finishes no goal with a task that is about to start', async () => {
    const { goals } = goalsWith({
      goal: approvedGoal(),
      progress: { starting: 1 },
    });

    await expect(goals.achieve(JUNO, 'goal_1', 'Checked.')).rejects.toThrow(
      'open task',
    );
  });

  it('knows no goal of another agent', async () => {
    const { goals } = goalsWith({ goal: approvedGoal() });

    await expect(
      goals.achieve(AgentId.of('agent_milo'), 'goal_1', 'Checked.'),
    ).rejects.toThrow('not found');
  });

  it('briefs the agent with its open goals', async () => {
    const { goals } = goalsWith({
      goal: approvedGoal(),
      progress: { spentDollars: 12.5 },
    });
    const briefing = GoalBriefing.section(await goals.openOf(JUNO, TEAM_ID));

    expect(briefing).toContain('Fix sign-in (goal_1, active)');
    expect(briefing).toContain('Spent $12.50 of $50.00');
    expect(briefing).toContain('It has no tasks yet.');
  });

  it('tells a task whose pull request nobody merged from a completed one', async () => {
    const ended = {
      id: 'task_1',
      title: 'Limit sign-in',
      lineId: 'line_api',
      stationId: 'review',
      finishedAt: new Date(),
      createdAt: new Date(),
      blockedBy: [],
      completed: false,
      openPullRequests: ['https://github.com/acme/api/pull/7'],
    };
    const { goals } = goalsWith({
      goal: approvedGoal(),
      progress: {
        tasks: [
          ended,
          { ...ended, id: 'task_2', completed: true, openPullRequests: [] },
          {
            ...ended,
            id: 'task_3',
            finishedAt: null,
            blockedBy: ['task_1'],
            openPullRequests: [],
          },
        ],
      },
    });
    const briefing = GoalBriefing.standing(await goals.openOf(JUNO, TEAM_ID));

    expect(briefing).toContain(
      '(task_1): its work is done, but a person must still merge https://github.com/acme/api/pull/7',
    );
    expect(briefing).toContain('(task_2): completed');
    expect(briefing).toContain(
      '(task_3): waits until other tasks are completed',
    );
  });

  it('says that a proposed goal waits for a person', async () => {
    const { goals } = goalsWith({ goal: proposedGoal() });

    expect(GoalBriefing.section(await goals.openOf(JUNO, TEAM_ID))).toContain(
      'waits for a person to approve it',
    );
  });
});
