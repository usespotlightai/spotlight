import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Goal } from '@work/domain/aggregates/goal.aggregate';
import { InvalidGoalTransitionError } from '@work/domain/exceptions/invalid-goal-transition.error';
import { InvalidGoalError } from '@work/domain/exceptions/invalid-goal.error';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { GoalBudget } from '@work/domain/value-objects/goal-budget.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { GoalTerms } from '@work/domain/value-objects/goal-terms.vo';
import { GoalText } from '@work/domain/value-objects/goal-text.vo';
import { GoalTitle } from '@work/domain/value-objects/goal-title.vo';
import { describe, expect, it } from 'vitest';

const ADA = UserId.of('ada');
const BEA = UserId.of('bea');
const API = LineId.of('line_api');
const WEB = LineId.of('line_web');
const AT = new Date('2026-12-29T23:00:00.000Z');

const terms = (over: { lines?: LineId[]; dollars?: number } = {}) =>
  GoalTerms.of({
    doneWhen: GoalText.of('what done means', 'Every endpoint has a limit.'),
    lines: over.lines ?? [API],
    budget: GoalBudget.of(over.dollars ?? 100),
  });

const text = (value: string) => GoalText.of('text', value);

const proposed = () =>
  Goal.propose({
    id: GoalId.of('goal_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: AgentId.of('agent_1'),
    chatId: ChatId.of('chat_1'),
    proposedBy: RunId.of('run_1'),
    title: GoalTitle.of('Limit every endpoint'),
    terms: terms(),
    plan: text('First the gateway.'),
    at: AT,
  });

const active = () => proposed().approve(terms(), ADA, AT);

const changes = (goal: Goal) =>
  goal.pullEvents().map((each) => ('change' in each ? each.change : each.kind));

const spent = (spentDollars: number, openTasks = 0) => ({
  spentDollars,
  openTasks,
});

const left = (openTasks: number, awaitingMerge = 0) => ({
  openTasks,
  awaitingMerge,
});

describe('Goal', () => {
  it('starts no task before a person approved it', () => {
    expect(proposed().startRefusal(API, spent(0))).toBe('goal-not-active');
    expect(active().startRefusal(API, spent(0))).toBeNull();
  });

  it('starts tasks only on its lines and within its budget', () => {
    expect(active().startRefusal(WEB, spent(0))).toBe('line-outside-goal');
    expect(active().startRefusal(API, spent(99.99))).toBeNull();
    expect(active().startRefusal(API, spent(100))).toBe('budget-used-up');
  });

  it('has at most five open tasks, as they go on beyond its budget', () => {
    expect(active().startRefusal(API, spent(0, 4))).toBeNull();
    expect(active().startRefusal(API, spent(0, 5))).toBe('too-many-open');
  });

  it('takes back what it asked for when it wants the approved terms again', () => {
    const goal = active()
      .askFor(terms({ dollars: 200 }), AT)
      .askFor(terms(), AT);

    expect(goal.awaitsDecision).toBe(false);
    expect(changes(goal)).toContain('terms-withdrawn');
  });

  it('is not approved when its terms changed since the person read them', () => {
    const changed = proposed().askFor(terms({ dollars: 500 }), AT);

    expect(() => changed.approve(terms(), ADA, AT)).toThrow(
      InvalidGoalTransitionError,
    );
    expect(changed.approve(terms({ dollars: 500 }), ADA, AT).isActive).toBe(
      true,
    );
  });

  it('changes its plan without asking', () => {
    const goal = active().replan(text('First the worker.'), AT);

    expect(goal.plan.value).toBe('First the worker.');
    expect(goal.isActive).toBe(true);
    expect(changes(goal)).toEqual(['proposed', 'approved', 'replanned']);
  });

  it('keeps to the approved terms until a person approves others', () => {
    const wanted = terms({ lines: [API, WEB], dollars: 200 });
    const asking = active().askFor(wanted, AT);

    expect(asking.startRefusal(WEB, spent(0))).toBe('line-outside-goal');
    expect(asking.startRefusal(API, spent(150))).toBe('budget-used-up');

    const agreed = asking.approveTerms(wanted, BEA, AT);

    expect(agreed.startRefusal(WEB, spent(150))).toBeNull();
    expect(agreed.approvedBy?.equals(BEA)).toBe(true);
    expect(agreed.wantedTerms).toBeNull();
  });

  it('works on with the old terms when a person turns others down', () => {
    const goal = active()
      .askFor(terms({ dollars: 200 }), AT)
      .dismissTerms(BEA, AT);

    expect(goal.isActive).toBe(true);
    expect(goal.terms.budget.dollars).toBe(100);
    expect(() => goal.dismissTerms(BEA, AT)).toThrow(
      InvalidGoalTransitionError,
    );
  });

  it('is not achieved while a task is open', () => {
    expect(() => active().achieve(text('Done.'), left(1), AT)).toThrow(
      'Goal still has 1 open task, with any that you started a moment ago. Finish or delete it first.',
    );

    expect(() => active().achieve(text('Done.'), left(0, 2), AT)).toThrow(
      'Goal still has 2 finished tasks whose pull request nobody merged.',
    );

    const goal = active().achieve(text('Done.'), left(0), AT);

    expect(goal.state).toBe('achieved');
    expect(goal.startRefusal(API, spent(0))).toBe('goal-not-active');
  });

  it('starts nothing more once a person stopped it, until one reopens it', () => {
    const stopped = active().stop(BEA, AT);

    expect(stopped.startRefusal(API, spent(0))).toBe('goal-not-active');
    expect(() => stopped.replan(text('Other.'), AT)).toThrow(
      InvalidGoalTransitionError,
    );
    expect(stopped.reopen(ADA, AT).startRefusal(API, spent(0))).toBeNull();
  });

  it('can be read back in every state', () => {
    const { ...stored } = {
      id: GoalId.of('goal_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      agent: AgentId.of('agent_1'),
      chatId: ChatId.of('chat_1'),
      proposedBy: RunId.of('run_1'),
      title: GoalTitle.of('Limit every endpoint'),
      terms: terms(),
      wantedTerms: null,
      plan: text('Plan.'),
      state: 'active' as const,
      approvedBy: null,
      report: null,
      proposedAt: AT,
      endedAt: null,
      version: 1,
    };

    expect(() => Goal.rehydrate(stored)).toThrow('has an approver');
    expect(Goal.rehydrate({ ...stored, approvedBy: ADA }).isActive).toBe(true);
  });

  it('needs a line and a sound budget', () => {
    expect(() => terms({ lines: [] })).toThrow(InvalidGoalError);
    expect(() => terms({ dollars: 0 })).toThrow(InvalidGoalError);
    expect(() => terms({ dollars: 1.5 })).toThrow(InvalidGoalError);
    expect(terms({ lines: [API, API] }).lines).toHaveLength(1);
  });
});
