import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';

const MAX_LENGTH = 20_000;

/** How an agent must work, in the words of its team. Empty when Spotlight's own briefing and its role are enough. */
export class AgentPrompt {
  private readonly kind = 'agent-prompt';

  private constructor(readonly value: string) {}

  static of(written: string): AgentPrompt {
    if (written.length > MAX_LENGTH) {
      throw new InvalidAgentError(
        ['prompt'],
        `must be at most ${MAX_LENGTH} characters`,
      );
    }

    return new AgentPrompt(written);
  }

  static get none(): AgentPrompt {
    return new AgentPrompt('');
  }

  equals(other: AgentPrompt): boolean {
    return other instanceof AgentPrompt && this.value === other.value;
  }
}
