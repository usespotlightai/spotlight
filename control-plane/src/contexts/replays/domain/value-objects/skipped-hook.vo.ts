import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';

export class SkippedHook {
  private constructor(
    readonly hook: string,
    readonly because: string,
  ) {}

  static of(hook: string, because: string): SkippedHook {
    const key = hook.trim();
    const reason = because.trim();

    if (key === '' || reason === '') {
      throw new InvalidReplayError('hook skips need a hook key and a reason');
    }

    return new SkippedHook(key, reason);
  }

  static distinct(skipped: readonly SkippedHook[]): readonly SkippedHook[] {
    return skipped.filter(
      (each, at) =>
        skipped.findIndex((other) => other.hook === each.hook) === at,
    );
  }

  equals(other: SkippedHook): boolean {
    return this.hook === other.hook && this.because === other.because;
  }
}
