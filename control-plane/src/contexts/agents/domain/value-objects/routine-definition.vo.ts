import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import type { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { isSlug } from '@shared-kernel/domain/value-objects/identifier-shapes';

const MAX_LENGTH = 4_000;

/** A routine as Terraform declares it: what wakes the agent, and what it must do then. */
export class RoutineDefinition {
  private readonly kind = 'routine-definition';

  private constructor(
    readonly key: string,
    readonly trigger: RoutineTrigger,
    readonly instruction: string,
  ) {}

  static of(written: {
    key: string;
    trigger: RoutineTrigger;
    instruction: string;
  }): RoutineDefinition {
    const key = written.key.trim();

    if (!isSlug(key)) {
      throw InvalidIdentifierError.notSlug('routine key', 'shared-causes');
    }

    if (!written.instruction.trim()) {
      throw new InvalidAgentError(['instruction'], 'must not be empty');
    }

    if (written.instruction.length > MAX_LENGTH) {
      throw new InvalidAgentError(
        ['instruction'],
        `must be at most ${MAX_LENGTH} characters`,
      );
    }

    return new RoutineDefinition(key, written.trigger, written.instruction);
  }

  equals(other: RoutineDefinition): boolean {
    return (
      other instanceof RoutineDefinition &&
      this.key === other.key &&
      this.trigger.equals(other.trigger) &&
      this.instruction === other.instruction
    );
  }
}
