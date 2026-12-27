import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

const MAX_LENGTH = 24;

const SHAPE = /^\p{L}[\p{L}\p{M}\p{N}-]*$/u;

// Words that already mean something in a tag: the app itself, or everybody in a Slack channel.
const RESERVED: ReadonlySet<string> = new Set([
  'spotlight',
  'here',
  'channel',
  'everyone',
]);

const isShaped = (value: string): boolean =>
  SHAPE.test(value) && value.length <= MAX_LENGTH;

/** What people call an agent and tag it by, as in @Juno. The case of the letters makes no difference. */
export class AgentName {
  private readonly kind = 'agent-name';

  private constructor(readonly value: string) {}

  static of(raw: string): AgentName {
    const value = raw.trim().normalize('NFC');

    if (!isShaped(value)) {
      throw new InvalidAgentError(
        ['name'],
        `must be one word of at most ${MAX_LENGTH} characters that starts with a letter`,
      );
    }

    if (RESERVED.has(value.toLowerCase())) {
      throw new InvalidAgentError(
        ['name'],
        `can’t be ${value}. Please choose another name`,
        `An agent can’t be called ${value}. Please choose another name.`,
      );
    }

    return new AgentName(value);
  }

  static rehydrate(stored: string): AgentName {
    if (!isShaped(stored)) {
      throw new InconsistentStateError(
        'agent name',
        'was stored in a shape it cannot take',
      );
    }

    return new AgentName(stored);
  }

  /** Null for a text that cannot be the name of an agent. */
  static parsed(raw: string): AgentName | null {
    try {
      return AgentName.of(raw);
    } catch (error) {
      if (error instanceof InvalidAgentError) {
        return null;
      }

      throw error;
    }
  }

  /** The form that no two agents of a workspace share. */
  get tag(): string {
    return this.value.toLowerCase();
  }

  equals(other: AgentName): boolean {
    return other instanceof AgentName && this.tag === other.tag;
  }

  toString(): string {
    return this.value;
  }
}
