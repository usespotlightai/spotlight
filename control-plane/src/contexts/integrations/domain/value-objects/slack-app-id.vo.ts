import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

const SHAPE = /^[A-Z0-9]{2,40}$/;

export class SlackAppId {
  private constructor(readonly value: string) {}

  static of(raw: string): SlackAppId {
    if (!SHAPE.test(raw)) {
      throw new InvalidIdentifierError(
        'slack app',
        'is what Slack calls the app, as in A0123456789',
      );
    }

    return new SlackAppId(raw);
  }

  static rehydrate(stored: string): SlackAppId {
    if (!SHAPE.test(stored)) {
      throw new InconsistentStateError(
        'slack app',
        'was stored in a shape it cannot take',
      );
    }

    return new SlackAppId(stored);
  }

  equals(other: SlackAppId): boolean {
    return other instanceof SlackAppId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
