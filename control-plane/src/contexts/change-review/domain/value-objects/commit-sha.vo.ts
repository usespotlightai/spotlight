import { startOf } from '@shared-kernel/domain/cut';

const SHA = /^[0-9a-f]{40}$/;

const SHORT_LENGTH = 7;

export class CommitSha {
  private constructor(readonly value: string) {}

  static parsed(raw: string): CommitSha | null {
    const sha = raw.trim().toLowerCase();

    return SHA.test(sha) ? new CommitSha(sha) : null;
  }

  equals(other: CommitSha): boolean {
    return this.value === other.value;
  }

  get short(): string {
    return startOf(this.value, SHORT_LENGTH);
  }

  toString(): string {
    return this.value;
  }
}
