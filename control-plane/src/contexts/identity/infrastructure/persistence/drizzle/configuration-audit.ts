import type {
  ChangedBy,
  ConfigurationChangeDto,
} from '@identity/application/dto/configuration-change.dto';
import type {
  AuditPage,
  ConfigurationAuditPort,
} from '@identity/application/ports/configuration-audit.port';
import { changedAsCode } from '@identity/domain/services/configuration-as-code';
import { IssuedTokenGrant } from '@identity/domain/value-objects/issued-token-grant.vo';
import { configurationChange } from '@identity/infrastructure/persistence/drizzle/schemas/configuration-change.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type {
  ConfigurationChange,
  ResourceType,
} from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, desc, eq, lt, ne } from 'drizzle-orm';

type Row = typeof configurationChange.$inferSelect;

const actorColumns = (actor: Actor | null) => {
  if (!actor) {
    return {
      actor: 'spotlight' as const,
      userId: null,
      tokenId: null,
      trustId: null,
      client: null,
    };
  }

  const { principal } = actor;

  return {
    actor: principal.kind,
    userId: principal.userId.value,
    tokenId:
      principal.kind === 'token'
        ? IssuedTokenGrant.of(principal).tokenId.value
        : null,
    trustId:
      principal.kind === 'token'
        ? (IssuedTokenGrant.of(principal).issuedByTrustId?.value ?? null)
        : null,
    client: actor.client.toString(),
  };
};

const changedBy = (row: Row): ChangedBy => {
  if (row.actor === 'token' && nonEmpty(row.tokenId) && nonEmpty(row.userId)) {
    return {
      kind: 'token',
      tokenId: row.tokenId,
      userId: row.userId,
      trust: row.trustId,
    };
  }

  if (row.actor === 'person' && nonEmpty(row.userId)) {
    return { kind: 'person', userId: row.userId };
  }

  return { kind: 'spotlight' };
};

const toChange = (row: Row): ConfigurationChangeDto => ({
  seq: row.seq,
  resource: row.resource,
  resourceId: row.resourceId,
  key: row.key,
  action: row.action,
  by: changedBy(row),
  client: row.client,
  details: row.details,
  at: row.recordedAt,
});

@Injectable()
export class DrizzleConfigurationAudit implements ConfigurationAuditPort {
  constructor(private readonly context: DrizzleContext) {}

  async record(change: ConfigurationChange): Promise<void> {
    await this.context.db.insert(configurationChange).values({
      workspaceId: change.by.workspaceId.value,
      resource: change.resource,
      resourceId: change.resourceId,
      key: change.key,
      action: change.action,
      details: change.recordedDetail,
      asCode: changedAsCode(change),
      ...actorColumns(change.by.actor),
    });
  }

  async changesIn(
    workspaceId: WorkspaceId,
    page: AuditPage,
  ): Promise<readonly ConfigurationChangeDto[]> {
    const rows = await this.context.db
      .select()
      .from(configurationChange)
      .where(
        and(
          eq(configurationChange.workspaceId, workspaceId.value),
          page.before === null
            ? undefined
            : lt(configurationChange.seq, page.before),
        ),
      )
      .orderBy(desc(configurationChange.seq))
      .limit(page.limit);

    return rows.map(toChange);
  }

  async lastChangeBySomebody(
    workspaceId: WorkspaceId,
    resource: ResourceType,
    resourceId: string,
  ): Promise<ConfigurationChangeDto | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(configurationChange)
        .where(
          and(
            eq(configurationChange.workspaceId, workspaceId.value),
            eq(configurationChange.resource, resource),
            eq(configurationChange.resourceId, resourceId),
            ne(configurationChange.actor, 'spotlight'),
          ),
        )
        .orderBy(desc(configurationChange.seq))
        .limit(1),
    );

    return row ? toChange(row) : null;
  }
}
