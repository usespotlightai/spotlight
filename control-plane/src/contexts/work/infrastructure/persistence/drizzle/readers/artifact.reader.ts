import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  ArtifactReaderPort,
  ArtifactRecord,
} from '@work/application/ports/artifact-reader.port';
import type { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import {
  artifact,
  artifactVersion,
} from '@work/infrastructure/persistence/drizzle/schemas/artifact.schema';
import { and, desc, eq, type SQL } from 'drizzle-orm';

@Injectable()
export class DrizzleArtifactReader implements ArtifactReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async find(id: ArtifactId): Promise<ArtifactRecord | null> {
    return (await this.where(eq(artifact.id, id.value)))[0] ?? null;
  }

  ofAgent(teamId: TeamId, agentId: AgentId): Promise<ArtifactRecord[]> {
    return this.where(
      and(
        eq(artifact.teamId, teamId.value),
        eq(artifact.agentId, agentId.value),
      ),
    );
  }

  ofChat(teamId: TeamId, chatId: ChatId): Promise<ArtifactRecord[]> {
    return this.where(
      and(eq(artifact.teamId, teamId.value), eq(artifact.chatId, chatId.value)),
    );
  }

  // The newest version comes first, so the artifacts do too.
  private async where(where: SQL | undefined): Promise<ArtifactRecord[]> {
    const rows = await this.db
      .select({ artifact, published: artifactVersion })
      .from(artifact)
      .innerJoin(artifactVersion, eq(artifactVersion.artifactId, artifact.id))
      .where(where)
      .orderBy(desc(artifactVersion.publishedAt), desc(artifactVersion.number));
    const found = new Map<
      string,
      { row: typeof artifact.$inferSelect; versions: typeof rows }
    >();

    for (const row of rows) {
      const known = found.get(row.artifact.id);

      if (known) {
        known.versions.push(row);
      } else {
        found.set(row.artifact.id, { row: row.artifact, versions: [row] });
      }
    }

    return [...found.values()].map(({ row, versions }) => ({
      id: row.id,
      workspaceId: row.workspaceId,
      teamId: row.teamId,
      chatId: row.chatId,
      agentId: row.agentId,
      title: row.title,
      readerId: row.readerId,
      versions: versions
        .map(({ published }) => ({
          number: published.number,
          file: {
            id: published.fileId,
            name: published.name,
            contentType: published.contentType,
            size: published.size,
          },
          runId: published.runId,
          publishedAt: published.publishedAt,
        }))
        .sort((one, other) => other.number - one.number),
    }));
  }
}
