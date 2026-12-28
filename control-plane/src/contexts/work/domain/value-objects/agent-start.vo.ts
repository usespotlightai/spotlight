import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

// How a named agent came to start a task: people asked it to, or it did so on its own.
export class AgentStart {
  private constructor(
    readonly agent: SpeakingAgent,
    // Who asked. Null when nobody did, and when several people did and none of them was named.
    readonly askedBy: UserId | null,
    readonly onItsOwn: boolean,
  ) {}

  static asked(agent: SpeakingAgent, askedBy: UserId | null): AgentStart {
    return new AgentStart(agent, askedBy, false);
  }

  static onItsOwn(agent: SpeakingAgent): AgentStart {
    return new AgentStart(agent, null, true);
  }

  equals(other: AgentStart): boolean {
    return (
      this.agent.equals(other.agent) &&
      this.onItsOwn === other.onItsOwn &&
      (this.askedBy === null
        ? other.askedBy === null
        : other.askedBy !== null && this.askedBy.equals(other.askedBy))
    );
  }
}
