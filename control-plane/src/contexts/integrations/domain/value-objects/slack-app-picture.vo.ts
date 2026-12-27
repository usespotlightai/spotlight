import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

const SHAPE = /^[a-z]{1,20}-[a-z]{1,20}$/;

/** The picture of an app in Slack: the avatar of its agent, as in star-amber. */
export class SlackAppPicture {
  private constructor(readonly value: string) {}

  static of(avatar: {
    readonly shape: string;
    readonly color: string;
  }): SlackAppPicture {
    const value = `${avatar.shape}-${avatar.color}`;

    if (!SHAPE.test(value)) {
      throw new InvalidIdentifierError(
        'slack app picture',
        'is a shape and a color, as in star-amber',
      );
    }

    return new SlackAppPicture(value);
  }

  static rehydrate(stored: string): SlackAppPicture {
    if (!SHAPE.test(stored)) {
      throw new InconsistentStateError(
        'slack app picture',
        'was stored in a shape it cannot take',
      );
    }

    return new SlackAppPicture(stored);
  }

  equals(other: SlackAppPicture): boolean {
    return other instanceof SlackAppPicture && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
