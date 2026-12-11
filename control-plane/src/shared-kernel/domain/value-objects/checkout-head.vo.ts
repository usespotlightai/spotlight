import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidCheckoutHeadError } from '@shared-kernel/domain/exceptions/invalid-checkout-head.error';

const FULL_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export interface CheckoutHeadParts {
  readonly path: string;
  readonly commit: string;
  /** The commit the checkout's base branch was at, as the run fetched it, when the run started. */
  readonly base?: string;
}

export class CheckoutHead {
  private constructor(
    readonly path: string,
    readonly commit: string,
    readonly base: string | null,
  ) {}

  static of(parts: CheckoutHeadParts): CheckoutHead {
    const path = parts.path.trim();
    const commit = parts.commit.trim();
    const base = parts.base?.trim() ?? '';

    if (!path) {
      throw new InvalidCheckoutHeadError('must name its checkout by its path');
    }

    if (!FULL_COMMIT.test(commit)) {
      throw new InvalidCheckoutHeadError(
        `must name the commit of ${path} by its full SHA, not ${commit || 'nothing'}`,
      );
    }

    if (base !== '' && !FULL_COMMIT.test(base)) {
      throw new InvalidCheckoutHeadError(
        `must name the base commit of ${path} by its full SHA, not ${base}`,
      );
    }

    return new CheckoutHead(path, commit, base === '' ? null : base);
  }

  static rehydrate(parts: CheckoutHeadParts): CheckoutHead {
    try {
      return CheckoutHead.of(parts);
    } catch (error) {
      if (error instanceof InvalidCheckoutHeadError) {
        throw new InconsistentStateError('checkout head', error.message);
      }

      throw error;
    }
  }

  get parts(): CheckoutHeadParts {
    return this.base === null
      ? { path: this.path, commit: this.commit }
      : { path: this.path, commit: this.commit, base: this.base };
  }

  /** The same checkout at the same commit: a later attempt reads its base branch afresh, so the base may differ. */
  equals(other: CheckoutHead): boolean {
    return this.path === other.path && this.commit === other.commit;
  }
}
