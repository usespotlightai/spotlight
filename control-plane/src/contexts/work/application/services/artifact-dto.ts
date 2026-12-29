import type { ArtifactDto } from '@work/application/dto/artifact.dto';
import type { ArtifactRecord } from '@work/application/ports/artifact-reader.port';
import { artifactFormatOf } from '@work/domain/value-objects/artifact-format';

export const artifactDtoOf = (found: ArtifactRecord): ArtifactDto => ({
  id: found.id,
  title: found.title,
  agentId: found.agentId,
  sharedWithTeam: found.readerId === null,
  versions: found.versions.map((each) => ({
    number: each.number,
    format: artifactFormatOf(each.file),
    fileName: each.file.name,
    size: each.file.size,
    runId: each.runId,
    publishedAt: each.publishedAt,
  })),
});
