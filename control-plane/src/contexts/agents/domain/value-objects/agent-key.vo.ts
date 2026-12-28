import type { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import {
  isSlug,
  slugify,
} from '@shared-kernel/domain/value-objects/identifier-shapes';

// For a name that no key can be made of, such as one in Japanese.
const WITHOUT_LETTERS = 'agent';

// Zoë becomes zoe, not zo.
const withoutMarks = (name: string): string =>
  name.normalize('NFKD').replace(/\p{M}/gu, '');

/** What Terraform calls an agent in its team. It never changes, also when the agent gets another name. */
export class AgentKey {
  private readonly kind = 'agent-key';

  private constructor(readonly value: string) {}

  static of(raw: string): AgentKey {
    const value = raw.trim();

    if (!isSlug(value)) {
      throw InvalidIdentifierError.notSlug('agent key', 'juno');
    }

    return new AgentKey(value);
  }

  /** A key made of the name, with a number when an agent of the team has it already. */
  static from(name: AgentName, taken: readonly AgentKey[]): AgentKey {
    const made = slugify(withoutMarks(name.value)) || WITHOUT_LETTERS;

    for (let count = 1; ; count += 1) {
      const key = new AgentKey(count === 1 ? made : `${made}-${count}`);

      if (!taken.some((each) => each.equals(key))) {
        return key;
      }
    }
  }

  equals(other: AgentKey): boolean {
    return other instanceof AgentKey && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
