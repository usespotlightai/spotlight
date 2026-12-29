import type { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

// What the runs of a chat work with.
export class ChatSetup {
  private constructor(
    readonly harness: HarnessId,
    readonly model: HarnessModel | null,
    readonly effort: Effort | null,
    readonly repositories: readonly Repository[],
  ) {}

  static of(input: {
    readonly harness: HarnessId;
    readonly model: HarnessModel | null;
    readonly effort: Effort | null;
    readonly repositories: readonly Repository[];
  }): ChatSetup {
    return new ChatSetup(
      input.harness,
      input.model,
      input.effort,
      input.repositories,
    );
  }

  equals(other: ChatSetup): boolean {
    return (
      this.harness.equals(other.harness) &&
      this.model?.value === other.model?.value &&
      this.effort?.value === other.effort?.value &&
      this.repositories.length === other.repositories.length &&
      this.repositories.every((each) =>
        other.repositories.some((one) => one.equals(each)),
      )
    );
  }
}
