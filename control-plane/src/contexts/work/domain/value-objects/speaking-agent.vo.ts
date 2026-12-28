import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

// A named agent as a task remembers it. The name stays readable after the agent is deleted.
export class SpeakingAgent {
  private constructor(
    readonly id: AgentId,
    readonly name: string,
  ) {}

  static of(agent: { id: string; name: string }): SpeakingAgent {
    if (!nonEmpty(agent.name)) {
      throw new InconsistentStateError('agent on a task', 'has no name');
    }

    return new SpeakingAgent(AgentId.of(agent.id), agent.name);
  }

  equals(other: SpeakingAgent): boolean {
    return this.id.equals(other.id) && this.name === other.name;
  }
}
