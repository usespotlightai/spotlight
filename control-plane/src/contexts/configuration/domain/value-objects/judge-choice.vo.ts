import type { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import type { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';

/** What a team's replay judge runs on: a harness with the team's harness profile, a model and an effort. */
export class JudgeChoice {
  private readonly kind = 'judge-choice';

  private constructor(
    readonly harness: HarnessId,
    readonly profile: ProfileKey,
    readonly model: HarnessModel,
    readonly effort: Effort,
  ) {}

  static of(input: {
    harness: HarnessId;
    profile: ProfileKey;
    model: HarnessModel;
    effort: Effort;
  }): JudgeChoice {
    return new JudgeChoice(
      input.harness,
      input.profile,
      input.model,
      input.effort,
    );
  }

  equals(other: JudgeChoice): boolean {
    return (
      other instanceof JudgeChoice &&
      this.harness.equals(other.harness) &&
      this.profile.equals(other.profile) &&
      this.model.equals(other.model) &&
      this.effort.equals(other.effort)
    );
  }
}
