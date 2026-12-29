import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import {
  CATALOG_INTEGRATION,
  INTEGRATION_KEY_SHAPE,
  SLUG_SHAPE,
} from '@shared-kernel/domain/value-objects/identifier-shapes';

const SHAPE = new RegExp(`^${INTEGRATION_KEY_SHAPE}(\\.${SLUG_SHAPE})?$`);

/** Every tool of one integration, as in sentry, or one of them, as in sentry.list-issues. */
export class ToolGrant {
  private readonly kind = 'tool-grant';

  private constructor(readonly value: string) {}

  static of(raw: string): ToolGrant {
    const value = raw.trim();

    if (!SHAPE.test(value) || value.split('.', 1)[0] === CATALOG_INTEGRATION) {
      throw new InvalidAgentError(
        ['tools'],
        'must name an integration, as in sentry, or one of its tools, as in sentry.list-issues',
      );
    }

    return new ToolGrant(value);
  }

  equals(other: ToolGrant): boolean {
    return other instanceof ToolGrant && this.value === other.value;
  }
}
