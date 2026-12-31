import { ApiProperty } from '@nestjs/swagger';
import {
  ARTIFACT_FORMAT_NAMES,
  type ArtifactContentLinksDto,
  type ArtifactDto,
  type ArtifactVersionDto,
  type PublishedArtifactDto,
} from '@work/application/dto/artifact.dto';

export class PublishedArtifactResponseDto {
  @ApiProperty({ example: 'Release notes' })
  readonly title: string;

  @ApiProperty({ example: 2 })
  readonly version: number;

  @ApiProperty({
    description: 'False while only the person in the chat can open it',
  })
  readonly sharedWithTeam: boolean;

  constructor(published: PublishedArtifactDto) {
    this.title = published.title;
    this.version = published.version;
    this.sharedWithTeam = published.sharedWithTeam;
  }
}

export class ArtifactVersionResponseDto {
  @ApiProperty({ example: 2, description: 'Counted from 1' })
  readonly number: number;

  @ApiProperty({
    enum: ARTIFACT_FORMAT_NAMES,
    enumName: 'ArtifactFormat',
    description: 'How it is shown. A `file` can only be downloaded',
  })
  readonly format: ArtifactVersionDto['format'];

  @ApiProperty({ example: 'release-notes.md' })
  readonly fileName: string;

  @ApiProperty({ example: 48213, description: 'In bytes' })
  readonly size: number;

  @ApiProperty({ description: 'The run that published it' })
  readonly runId: string;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly publishedAt: string;

  constructor(version: ArtifactVersionDto) {
    this.number = version.number;
    this.format = version.format;
    this.fileName = version.fileName;
    this.size = version.size;
    this.runId = version.runId;
    this.publishedAt = version.publishedAt.toISOString();
  }
}

export class ArtifactResponseDto {
  @ApiProperty({ example: '5f0c1d84-9c2e-4c8b-9a3d-2b7e6d5a1f47' })
  readonly id: string;

  @ApiProperty({ example: 'Release notes' })
  readonly title: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The agent that published it. Null only for an older artifact whose agent was deleted',
  })
  readonly agentId: string | null;

  @ApiProperty({
    description: 'False while only the caller can open it',
  })
  readonly sharedWithTeam: boolean;

  @ApiProperty({
    type: [ArtifactVersionResponseDto],
    description: 'Newest first',
  })
  readonly versions: readonly ArtifactVersionResponseDto[];

  constructor(artifact: ArtifactDto) {
    this.id = artifact.id;
    this.title = artifact.title;
    this.agentId = artifact.agentId;
    this.sharedWithTeam = artifact.sharedWithTeam;
    this.versions = artifact.versions.map(
      (each) => new ArtifactVersionResponseDto(each),
    );
  }
}

export class ArtifactContentLinksResponseDto {
  @ApiProperty({ enum: ARTIFACT_FORMAT_NAMES, enumName: 'ArtifactFormat' })
  readonly format: ArtifactContentLinksDto['format'];

  @ApiProperty({
    example: '/api/artifact-content/…',
    description:
      'Opens the content without a session, for a few minutes. Show it in a sandboxed frame',
  })
  readonly url: string;

  @ApiProperty({ example: '/api/artifact-content/…' })
  readonly downloadUrl: string;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly expiresAt: string;

  constructor(links: ArtifactContentLinksDto) {
    this.format = links.format;
    this.url = links.url;
    this.downloadUrl = links.downloadUrl;
    this.expiresAt = links.expiresAt.toISOString();
  }
}
