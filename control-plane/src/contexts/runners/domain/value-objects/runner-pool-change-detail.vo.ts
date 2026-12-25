import type { PoolMode } from '@runners/domain/value-objects/pool-access.vo';
import type {
  ChangeDetail,
  RecordedDetail,
} from '@shared-kernel/domain/value-objects/configuration-change.vo';

export class RunnerPoolChangeDetail implements ChangeDetail {
  private constructor(
    readonly mode: PoolMode,
    readonly tokenRotated: boolean,
    readonly secretRotated: boolean,
    readonly egressChanged: boolean,
    readonly disabled: boolean | null = null,
    readonly allowsSecrets: boolean | null = null,
    readonly allowsReviewWork: boolean | null = null,
    readonly workingCopiesChanged = false,
    // The run limit that the operator set on the platform pool, or null in it when the operator removed the limit. Null: the limit did not change. An event keeps undefined as null, so the two cases can't be undefined and null.
    readonly limit: { readonly maxRuns: number | null } | null = null,
  ) {}

  // A platform pool records the work it takes from the start, and that it starts disabled.
  static created(
    mode: PoolMode,
    start: {
      disabled: boolean;
      allowsSecrets: boolean;
      allowsReviewWork: boolean;
    } | null = null,
  ): RunnerPoolChangeDetail {
    return new RunnerPoolChangeDetail(
      mode,
      false,
      false,
      false,
      start?.disabled === true ? true : null,
      start?.allowsSecrets ?? null,
      start?.allowsReviewWork ?? null,
    );
  }

  static updated(
    mode: PoolMode,
    moved: {
      tokenRotated: boolean;
      secretRotated: boolean;
      egressChanged?: boolean;
      disabled?: boolean;
      allowsSecrets?: boolean;
      allowsReviewWork?: boolean;
      workingCopiesChanged?: boolean;
      maxRuns?: number | null;
    },
  ): RunnerPoolChangeDetail {
    return new RunnerPoolChangeDetail(
      mode,
      moved.tokenRotated,
      moved.secretRotated,
      moved.egressChanged ?? false,
      moved.disabled ?? null,
      moved.allowsSecrets ?? null,
      moved.allowsReviewWork ?? null,
      moved.workingCopiesChanged ?? false,
      moved.maxRuns === undefined ? null : { maxRuns: moved.maxRuns },
    );
  }

  recorded(): RecordedDetail {
    return {
      mode: this.mode,
      ...(this.tokenRotated ? { tokenRotated: true } : {}),
      ...(this.secretRotated ? { secretRotated: true } : {}),
      ...(this.egressChanged ? { egressChanged: true } : {}),
      ...(this.workingCopiesChanged ? { workingCopiesChanged: true } : {}),
      ...(typeof this.disabled === 'boolean'
        ? { disabled: this.disabled }
        : {}),
      ...(typeof this.allowsSecrets === 'boolean'
        ? { allowsSecrets: this.allowsSecrets }
        : {}),
      ...(typeof this.allowsReviewWork === 'boolean'
        ? { allowsReviewWork: this.allowsReviewWork }
        : {}),
      ...(this.limit ? { maxRuns: this.limit.maxRuns } : {}),
    };
  }
}
