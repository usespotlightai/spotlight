import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  type GoalChange,
  GoalChanged,
} from '@work/domain/events/goal-changed.event';
import { InvalidGoalTransitionError } from '@work/domain/exceptions/invalid-goal-transition.error';
import {
  GOAL_LIFECYCLE,
  type GoalState,
} from '@work/domain/lifecycles/goal.lifecycle';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';
import type { GoalTerms } from '@work/domain/value-objects/goal-terms.vo';
import type { GoalText } from '@work/domain/value-objects/goal-text.vo';
import type { GoalTitle } from '@work/domain/value-objects/goal-title.vo';
import type { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

interface GoalData {
  readonly id: GoalId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly agent: AgentId;
  // Where people agreed on it. Its news goes there.
  readonly chatId: ChatId;
  // The run of its agent that proposed it.
  readonly proposedBy: RunId;
  readonly title: GoalTitle;
  // What a person approved, or is asked to approve while the goal is proposed.
  readonly terms: GoalTerms;
  // Other terms that the agent asks for while it works on the approved ones.
  readonly wantedTerms: GoalTerms | null;
  // How the agent means to get there. It changes this without asking.
  readonly plan: GoalText;
  readonly state: GoalState;
  readonly approvedBy: UserId | null;
  // How the agent found that it is done.
  readonly report: GoalText | null;
  readonly proposedAt: Date;
  readonly endedAt: Date | null;
  readonly version: number;
}

export type GoalStartRefusal =
  | 'goal-not-active'
  | 'line-outside-goal'
  | 'budget-used-up'
  | 'too-many-open';

// A budget is spent only once a run ends, and a waiting task starts by itself. So this bounds how far a goal can go beyond it.
const MAX_OPEN_TASKS = 5;

// What a goal did so far.
export interface GoalStanding {
  readonly spentDollars: number;
  // Also those that wait or are about to start.
  readonly openTasks: number;
  // Tasks whose agents are done, but whose pull requests are still open.
  readonly awaitingMerge: number;
}

const WHY_NOT: Readonly<Record<GoalStartRefusal, string>> = {
  'goal-not-active':
    'Goal is not active. A person must approve or reopen it before you start tasks for it.',
  'line-outside-goal':
    'Goal does not cover this line. Ask for it with change-goal, and a person decides.',
  'budget-used-up':
    'Goal has used up its budget. Ask for more with change-goal, and a person decides.',
  'too-many-open': `Goal already has ${MAX_OPEN_TASKS} open tasks, with any that you started a moment ago. Start the next one when one of them ends.`,
};

// An outcome that an agent answers for. A person approves its terms once, and within them the agent starts its tasks
// without asking.
export class Goal extends EventRecorder {
  private constructor(private readonly data: GoalData) {
    super();
  }

  static propose(
    input: Pick<
      GoalData,
      | 'id'
      | 'workspaceId'
      | 'teamId'
      | 'agent'
      | 'chatId'
      | 'proposedBy'
      | 'title'
      | 'terms'
      | 'plan'
    > & { readonly at: Date },
  ): Goal {
    const { at, ...data } = input;
    const goal = new Goal({
      ...data,
      wantedTerms: null,
      state: 'proposed',
      approvedBy: null,
      report: null,
      proposedAt: at,
      endedAt: null,
      version: 0,
    });
    goal.recordChange('proposed', null, at);

    return goal;
  }

  static rehydrate(data: GoalData): Goal {
    const wasApproved = data.state !== 'proposed' && data.state !== 'dismissed';

    if (wasApproved !== (data.approvedBy !== null)) {
      throw new InconsistentStateError(
        'goal',
        'has an approver exactly when it was approved',
      );
    }

    if (data.wantedTerms !== null && data.state !== 'active') {
      throw new InconsistentStateError(
        'goal',
        'asks for other terms only while it is active',
      );
    }

    if ((data.state === 'achieved') !== (data.report !== null)) {
      throw new InconsistentStateError(
        'goal',
        'has a report exactly when it is achieved',
      );
    }

    return new Goal(data);
  }

  get id(): GoalId {
    return this.data.id;
  }

  get workspaceId(): WorkspaceId {
    return this.data.workspaceId;
  }

  get teamId(): TeamId {
    return this.data.teamId;
  }

  get agent(): AgentId {
    return this.data.agent;
  }

  get chatId(): ChatId {
    return this.data.chatId;
  }

  get proposedBy(): RunId {
    return this.data.proposedBy;
  }

  get title(): GoalTitle {
    return this.data.title;
  }

  get terms(): GoalTerms {
    return this.data.terms;
  }

  get wantedTerms(): GoalTerms | null {
    return this.data.wantedTerms;
  }

  get plan(): GoalText {
    return this.data.plan;
  }

  get state(): GoalState {
    return this.data.state;
  }

  get approvedBy(): UserId | null {
    return this.data.approvedBy;
  }

  get report(): GoalText | null {
    return this.data.report;
  }

  get proposedAt(): Date {
    return this.data.proposedAt;
  }

  get endedAt(): Date | null {
    return this.data.endedAt;
  }

  get version(): number {
    return this.data.version;
  }

  // On whether to start, or on other terms.
  get awaitsDecision(): boolean {
    return this.state === 'proposed' || this.wantedTerms !== null;
  }

  get isActive(): boolean {
    return this.data.state === 'active';
  }

  // Why the agent may not start a task for the goal now. Null when it may.
  startRefusal(
    line: LineId,
    { spentDollars, openTasks }: Omit<GoalStanding, 'awaitingMerge'>,
  ): GoalStartRefusal | null {
    if (!this.isActive) {
      return 'goal-not-active';
    }

    if (!this.terms.covers(line)) {
      return 'line-outside-goal';
    }

    if (this.terms.budget.isUsedUpBy(spentDollars)) {
      return 'budget-used-up';
    }

    return openTasks >= MAX_OPEN_TASKS ? 'too-many-open' : null;
  }

  assertGoesOn(): void {
    if (!this.isActive) {
      throw new InvalidGoalTransitionError(WHY_NOT['goal-not-active']);
    }
  }

  assertPaysForMore(spentDollars: number): void {
    this.assertGoesOn();

    if (this.terms.budget.isUsedUpBy(spentDollars)) {
      throw new InvalidGoalTransitionError(WHY_NOT['budget-used-up']);
    }
  }

  // Whoever approved the goal answers for its tasks.
  start(
    agent: SpeakingAgent,
    line: LineId,
    standing: GoalStanding,
  ): AgentStart {
    const refusal = this.startRefusal(line, standing);

    if (refusal !== null || this.approvedBy === null) {
      throw new InvalidGoalTransitionError(
        WHY_NOT[refusal ?? 'goal-not-active'],
      );
    }

    return AgentStart.forGoal(agent, this.id, this.approvedBy);
  }

  // The person saw these terms. When the agent has changed them since, nothing is approved.
  approve(seen: GoalTerms, by: UserId, at: Date): Goal {
    const state = GOAL_LIFECYCLE.next('approve', this.state);
    this.assertSeen(this.terms, seen);

    return this.changed({ state, approvedBy: by }, 'approved', by, at);
  }

  dismiss(by: UserId, at: Date): Goal {
    return this.changed(
      { state: GOAL_LIFECYCLE.next('dismiss', this.state), endedAt: at },
      'dismissed',
      by,
      at,
    );
  }

  replan(plan: GoalText, at: Date): Goal {
    this.assertOpen();

    return plan.equals(this.plan)
      ? this
      : this.changed({ plan }, 'replanned', null, at);
  }

  // Before the approval the agent only corrects its proposal. After it, a person decides.
  askFor(terms: GoalTerms, at: Date): Goal {
    this.assertOpen();

    if (this.state === 'proposed') {
      return terms.equals(this.terms)
        ? this
        : this.changed({ terms }, 'proposed', null, at);
    }

    // It wants the approved ones after all.
    if (terms.equals(this.terms)) {
      return this.wantedTerms === null
        ? this
        : this.changed({ wantedTerms: null }, 'terms-withdrawn', null, at);
    }

    if (this.wantedTerms?.equals(terms) === true) {
      return this;
    }

    return this.changed({ wantedTerms: terms }, 'terms-proposed', null, at);
  }

  approveTerms(seen: GoalTerms, by: UserId, at: Date): Goal {
    const wanted = this.wanted();
    this.assertSeen(wanted, seen);

    return this.changed(
      { terms: wanted, wantedTerms: null, approvedBy: by },
      'terms-approved',
      by,
      at,
    );
  }

  dismissTerms(by: UserId, at: Date): Goal {
    this.wanted();

    return this.changed({ wantedTerms: null }, 'terms-dismissed', by, at);
  }

  achieve(
    report: GoalText,
    {
      openTasks,
      awaitingMerge,
    }: Pick<GoalStanding, 'openTasks' | 'awaitingMerge'>,
    at: Date,
  ): Goal {
    const state = GOAL_LIFECYCLE.next('achieve', this.state);

    if (openTasks > 0) {
      throw new InvalidGoalTransitionError(
        `Goal still has ${openTasks} open ${openTasks === 1 ? 'task' : 'tasks'}, with any that you started a moment ago. Finish or delete ${openTasks === 1 ? 'it' : 'them'} first.`,
      );
    }

    if (awaitingMerge > 0) {
      throw new InvalidGoalTransitionError(
        `Goal still has ${awaitingMerge} finished ${awaitingMerge === 1 ? 'task' : 'tasks'} whose pull request nobody merged. Ask a person to merge, and finish the goal after that.`,
      );
    }

    return this.changed(
      { state, report, wantedTerms: null, endedAt: at },
      'achieved',
      null,
      at,
    );
  }

  stop(by: UserId, at: Date): Goal {
    return this.changed(
      {
        state: GOAL_LIFECYCLE.next('stop', this.state),
        wantedTerms: null,
        endedAt: at,
      },
      'stopped',
      by,
      at,
    );
  }

  // Whoever takes it up again approves its terms again.
  reopen(by: UserId, at: Date): Goal {
    return this.changed(
      {
        state: GOAL_LIFECYCLE.next('reopen', this.state),
        approvedBy: by,
        report: null,
        endedAt: null,
      },
      'reopened',
      by,
      at,
    );
  }

  equals(other: Goal): boolean {
    return this.id.equals(other.id);
  }

  private wanted(): GoalTerms {
    if (this.data.wantedTerms === null) {
      throw new InvalidGoalTransitionError(
        'Goal asks for no other terms. Somebody may have decided already.',
      );
    }

    return this.data.wantedTerms;
  }

  private assertOpen(): void {
    if (this.state !== 'proposed' && this.state !== 'active') {
      throw new InvalidGoalTransitionError(
        `Goal is ${this.state}. It cannot be changed.`,
      );
    }
  }

  private assertSeen(asked: GoalTerms, seen: GoalTerms): void {
    if (!asked.equals(seen)) {
      throw new InvalidGoalTransitionError(
        'Goal changed since you opened it. Read it again before you approve it.',
      );
    }
  }

  private changed(
    part: Partial<GoalData>,
    change: GoalChange,
    by: UserId | null,
    at: Date,
  ): Goal {
    const next = new Goal({ ...this.data, ...part });
    next.inheritEvents(this);
    next.recordChange(change, by, at);

    return next;
  }

  private recordChange(change: GoalChange, by: UserId | null, at: Date): void {
    this.record(
      new GoalChanged(
        this.id,
        this.workspaceId,
        this.teamId,
        this.agent,
        this.chatId,
        change,
        by,
        at,
      ),
    );
  }
}
