import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { isSlug } from '@shared-kernel/domain/value-objects/identifier-shapes';

/** Names the agent that looks after the tasks of a line. It can name one that its team does not have, or not yet. */
export class DefaultAgent {
  private constructor(readonly key: string) {}

  static of(raw: string): DefaultAgent {
    const key = raw.trim();

    if (!isSlug(key)) {
      throw InvalidIdentifierError.notSlug('default agent', 'juno');
    }

    return new DefaultAgent(key);
  }

  equals(other: DefaultAgent): boolean {
    return this.key === other.key;
  }
}
