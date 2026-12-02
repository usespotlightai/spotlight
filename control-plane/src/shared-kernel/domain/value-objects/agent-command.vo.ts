import { InvalidAgentCommandError } from '@shared-kernel/domain/exceptions/invalid-agent-command.error';

// The words of a command of the spotlight CLI that an agent runs in a run, as in `maintenance check`.
const WORDS = /^[a-z][a-z-]*( [a-z][a-z-]*)*$/;

/** A command of the spotlight CLI that a run's briefing has the agent run, by its words, as in `maintenance check`. */
export class AgentCommand {
  private constructor(readonly value: string) {}

  static of(raw: string): AgentCommand {
    if (!AgentCommand.isWellFormed(raw)) {
      throw new InvalidAgentCommandError(
        `must be named by its words, as in maintenance check, not "${raw}"`,
      );
    }

    return new AgentCommand(raw);
  }

  static isWellFormed(raw: string): boolean {
    return WORDS.test(raw);
  }

  equals(other: AgentCommand): boolean {
    return this.value === other.value;
  }
}
