import type { ArtifactFormat } from '@work/domain/value-objects/artifact-format';
import { ARTIFACT_FORMATS } from '@work/domain/value-objects/artifact-format';

export const ARTIFACT_FORMAT_NAMES = ARTIFACT_FORMATS;

export interface PublishedArtifactDto {
  readonly title: string;
  readonly version: number;
  readonly sharedWithTeam: boolean;
}

export interface ArtifactVersionDto {
  readonly number: number;
  readonly format: ArtifactFormat;
  readonly fileName: string;
  readonly size: number;
  readonly runId: string;
  readonly publishedAt: Date;
}

export interface ArtifactDto {
  readonly id: string;
  readonly title: string;
  readonly agentId: string | null;
  readonly sharedWithTeam: boolean;
  // Newest first.
  readonly versions: readonly ArtifactVersionDto[];
}

export interface ArtifactContentLinksDto {
  readonly format: ArtifactFormat;
  readonly url: string;
  readonly downloadUrl: string;
  readonly expiresAt: Date;
}

export interface ArtifactContentDto {
  readonly bytes: Uint8Array;
  readonly format: ArtifactFormat;
  readonly contentType: string;
  readonly fileName: string;
  readonly download: boolean;
}
