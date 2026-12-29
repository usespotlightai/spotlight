import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import { ArtifactVersion } from '@work/domain/entities/artifact-version.entity';
import { ArtifactTitleTakenError } from '@work/domain/exceptions/artifact-title-taken.error';
import { ArtifactVersionConflictError } from '@work/domain/exceptions/artifact-version-conflict.error';
import type { ArtifactRepository } from '@work/domain/repositories/artifact.repository';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import { ArtifactTitle } from '@work/domain/value-objects/artifact-title.vo';
import { ArtifactVersionNumber } from '@work/domain/value-objects/artifact-version-number.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { claimAttachments } from '@work/infrastructure/persistence/drizzle/attachment-claims';
import {
  artifact,
  artifactVersion,
} from '@work/infrastructure/persistence/drizzle/schemas/artifact.schema';
import { and, asc, eq, type SQL } from 'drizzle-orm';

type Row = typeof artifact.$inferSelect;
type VersionRow = typeof artifactVersion.$inferSelect;

const toVersion = (row: VersionRow): ArtifactVersion =>
  ArtifactVersion.of({
    number: ArtifactVersionNumber.of(row.number),
    file: Attachment.rehydrate({
      id: row.fileId,
      name: row.name,
      contentType: row.contentType,
      size: row.size,
    }),
    runId: RunId.of(row.runId),
    publishedAt: row.publishedAt,
  });

const toArtifact = (row: Row, versions: readonly VersionRow[]): Artifact =>
  Artifact.rehydrate({
    id: ArtifactId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    chatId: ChatId.of(row.chatId),
    agent: row.agentId === null ? null : AgentId.of(row.agentId),
    title: ArtifactTitle.rehydrate(row.title),
    audience:
      row.readerId === null
        ? ArtifactAudience.team()
        : ArtifactAudience.only(UserId.of(row.readerId)),
    versions: versions.map(toVersion),
    version: row.version,
  });

@Injectable()
export class DrizzleArtifactRepository implements ArtifactRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: Artifact): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.inserted(added);
      await this.writeVersions(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  private async inserted(added: Artifact): Promise<void> {
    try {
      await this.context.db.insert(artifact).values({
        id: added.id.value,
        workspaceId: added.workspaceId.value,
        teamId: added.teamId.value,
        chatId: added.chatId.value,
        agentId: added.agent?.value ?? null,
        title: added.title.value,
        readerId: added.audience.person?.value ?? null,
        version: added.version,
      });
    } catch (error) {
      if (violates(error, UNIQUE_VIOLATION, 'artifact_chat_title_uidx')) {
        throw new ArtifactTitleTakenError(added.title.value);
      }

      throw error;
    }
  }

  async save(saved: Artifact): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(artifact)
        .set({
          agentId: saved.agent?.value ?? null,
          readerId: saved.audience.person?.value ?? null,
          version: saved.version + 1,
        })
        .where(this.unchanged(saved))
        .returning({ id: artifact.id });

      if (written.length === 0) {
        throw new ArtifactVersionConflictError(saved.id.value);
      }

      await this.writeVersions(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  async remove(removed: Artifact): Promise<void> {
    await this.context.inTransaction(async () => {
      const gone = await this.context.db
        .delete(artifact)
        .where(this.unchanged(removed))
        .returning({ id: artifact.id });

      if (gone.length === 0) {
        throw new ArtifactVersionConflictError(removed.id.value);
      }

      await this.events.dispatch(removed.pullEvents());
    });
  }

  find(id: ArtifactId): Promise<Artifact | null> {
    return this.one(eq(artifact.id, id.value));
  }

  titled(chatId: ChatId, title: ArtifactTitle): Promise<Artifact | null> {
    return this.one(
      and(eq(artifact.chatId, chatId.value), eq(artifact.title, title.value)),
    );
  }

  idsOfChat(chatId: ChatId): Promise<ArtifactId[]> {
    return this.idsWhere(eq(artifact.chatId, chatId.value));
  }

  idsOfAgent(agentId: AgentId): Promise<ArtifactId[]> {
    return this.idsWhere(eq(artifact.agentId, agentId.value));
  }

  idsOfTeam(teamId: TeamId): Promise<ArtifactId[]> {
    return this.idsWhere(eq(artifact.teamId, teamId.value));
  }

  private unchanged(read: Artifact): SQL | undefined {
    return and(
      eq(artifact.id, read.id.value),
      eq(artifact.version, read.version),
    );
  }

  private async one(where: SQL | undefined): Promise<Artifact | null> {
    const found = firstOf(
      await this.context.db.select().from(artifact).where(where).limit(1),
    );

    return found
      ? toArtifact(
          found,
          await this.context.db
            .select()
            .from(artifactVersion)
            .where(eq(artifactVersion.artifactId, found.id))
            .orderBy(asc(artifactVersion.number)),
        )
      : null;
  }

  private async idsWhere(where: SQL): Promise<ArtifactId[]> {
    return (
      await this.context.db
        .select({ id: artifact.id })
        .from(artifact)
        .where(where)
        .orderBy(asc(artifact.id))
    ).map((each) => ArtifactId.of(each.id));
  }

  // A version never changes, so only the new ones are written.
  private async writeVersions(saved: Artifact): Promise<void> {
    await claimAttachments(
      this.context.db,
      saved.workspaceId,
      { artifactId: saved.id.value },
      saved.versions.map((each) => each.file),
    );
    await this.context.db
      .insert(artifactVersion)
      .values(
        saved.versions.map((each) => ({
          artifactId: saved.id.value,
          number: each.number.value,
          fileId: each.file.id.value,
          name: each.file.name,
          contentType: each.file.contentType,
          size: each.file.size,
          runId: each.runId.value,
          publishedAt: each.publishedAt,
        })),
      )
      .onConflictDoNothing({
        target: [artifactVersion.artifactId, artifactVersion.number],
      });
  }
}
