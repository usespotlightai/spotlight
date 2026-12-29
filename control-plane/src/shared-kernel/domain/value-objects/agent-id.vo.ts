import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class AgentId {
  private readonly kind = 'agent';

  private constructor(readonly value: string) {}

  static of(value: string): AgentId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('agent');
    }
    return new AgentId(value);
  }

  equals(other: AgentId): boolean {
    return other instanceof AgentId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
