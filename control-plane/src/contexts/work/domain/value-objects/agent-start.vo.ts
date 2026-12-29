import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';
import type { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

// How a named agent came to start a task: people asked it to, a person approved the goal it is for, or it did so on its own.
export class AgentStart {
  private constructor(
    readonly agent: SpeakingAgent,
    // Who asked. Null when nobody did, and when several people did and none of them was named.
    readonly askedBy: UserId | null,
    readonly onItsOwn: boolean,
    readonly goal: GoalId | null,
  ) {}

  static asked(agent: SpeakingAgent, askedBy: UserId | null): AgentStart {
    return new AgentStart(agent, askedBy, false, null);
  }

  // Whoever approved the goal answers for its tasks.
  static forGoal(
    agent: SpeakingAgent,
    goal: GoalId,
    approvedBy: UserId,
  ): AgentStart {
    return new AgentStart(agent, approvedBy, false, goal);
  }

  static onItsOwn(agent: SpeakingAgent): AgentStart {
    return new AgentStart(agent, null, true, null);
  }

  equals(other: AgentStart): boolean {
    return (
      this.agent.equals(other.agent) &&
      this.onItsOwn === other.onItsOwn &&
      (this.askedBy === null
        ? other.askedBy === null
        : other.askedBy !== null && this.askedBy.equals(other.askedBy)) &&
      (this.goal === null
        ? other.goal === null
        : other.goal !== null && this.goal.equals(other.goal))
    );
  }
}
