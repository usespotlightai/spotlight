import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';

const MAX_LENGTH = 80;

/** What an agent does, in a few words. Empty for one that does whatever its team asks. */
export class AgentRole {
  private readonly kind = 'agent-role';

  private constructor(readonly value: string) {}

  static of(raw: string): AgentRole {
    const value = raw.trim();

    if (value.length > MAX_LENGTH) {
      throw new InvalidAgentError(
        ['role'],
        `must be at most ${MAX_LENGTH} characters`,
      );
    }

    return new AgentRole(value);
  }

  equals(other: AgentRole): boolean {
    return other instanceof AgentRole && this.value === other.value;
  }
}
