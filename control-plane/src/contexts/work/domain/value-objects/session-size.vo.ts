import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

export const LARGE_SESSION = 150_000;

// Below the size where a harness summarizes by itself, which would lose detail before Spotlight can keep it.
const SHARE_BEFORE_FULL = 0.8;

const ASSUMED_WINDOW = 200_000;

// How much of its window the session of a chat fills, in tokens.
export class SessionSize {
  private constructor(
    readonly tokens: number,
    // Null when the harness did not say.
    readonly window: number | null,
  ) {}

  static of(tokens: number, window: number | null): SessionSize {
    if (tokens < 0 || (window !== null && window <= 0)) {
      throw new InconsistentStateError('session size', 'is not a size');
    }

    return new SessionSize(tokens, window);
  }

  get large(): boolean {
    return this.tokens >= LARGE_SESSION;
  }

  get nearlyFull(): boolean {
    return this.tokens >= (this.window ?? ASSUMED_WINDOW) * SHARE_BEFORE_FULL;
  }

  equals(other: SessionSize): boolean {
    return this.tokens === other.tokens && this.window === other.window;
  }
}
