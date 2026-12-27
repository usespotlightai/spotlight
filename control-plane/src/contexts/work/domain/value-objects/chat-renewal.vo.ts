import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';

export const RENEWAL_REASONS = ['size', 'quiet', 'harness'] as const;

export type RenewalReason = (typeof RENEWAL_REASONS)[number];

const MAX_LENGTH = 40_000;

// A chat goes on in a new session. The new one starts from this summary and the messages kept word for word.
export class ChatRenewal {
  private constructor(
    readonly reason: RenewalReason,
    readonly summary: string,
    // The harness of the new session.
    readonly harness: HarnessId,
    readonly kept: readonly MessagePosition[],
    readonly notebookRevision: number | null,
  ) {}

  static of(input: {
    reason: RenewalReason;
    summary: string;
    harness: HarnessId;
    kept: readonly MessagePosition[];
    notebookRevision: number | null;
  }): ChatRenewal {
    const summary = input.summary.trim();

    if (!summary) {
      throw new InconsistentStateError('chat renewal', 'has no summary');
    }

    return new ChatRenewal(
      input.reason,
      summary.slice(0, MAX_LENGTH),
      input.harness,
      input.kept,
      input.notebookRevision,
    );
  }

  keeps(position: MessagePosition): boolean {
    return this.kept.some((each) => each.equals(position));
  }

  equals(other: ChatRenewal): boolean {
    return (
      this.reason === other.reason &&
      this.summary === other.summary &&
      this.harness.equals(other.harness) &&
      this.notebookRevision === other.notebookRevision &&
      this.kept.length === other.kept.length &&
      this.kept.every((each) => other.keeps(each))
    );
  }
}
