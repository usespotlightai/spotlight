import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { ArtifactVersionNumber } from '@work/domain/value-objects/artifact-version-number.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';

// One published state of an artifact. It never changes.
export class ArtifactVersion {
  private constructor(
    readonly number: ArtifactVersionNumber,
    readonly file: Attachment,
    readonly runId: RunId,
    readonly publishedAt: Date,
  ) {}

  static of(input: {
    readonly number: ArtifactVersionNumber;
    readonly file: Attachment;
    readonly runId: RunId;
    readonly publishedAt: Date;
  }): ArtifactVersion {
    return new ArtifactVersion(
      input.number,
      input.file,
      input.runId,
      input.publishedAt,
    );
  }

  equals(other: ArtifactVersion): boolean {
    return this.number.equals(other.number);
  }
}
