import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import { AgentSpendVersionConflictError } from '@agents/domain/exceptions/agent-spend-version-conflict.error';
import type {
  AgentSpendRepository,
  OpenCharge,
} from '@agents/domain/repositories/agent-spend.repository';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import {
  agentCharge,
  agentSpend,
} from '@agents/infrastructure/persistence/drizzle/schemas/agent-spend.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';

const HELD = or(agentSpend.stopped, agentSpend.resting);

@Injectable()
export class DrizzleAgentSpends implements AgentSpendRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async of(agentId: AgentId, month: SpendingMonth): Promise<AgentSpend | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(agentSpend)
        .where(
          and(
            eq(agentSpend.agentId, agentId.value),
            eq(agentSpend.month, month.value),
          ),
        ),
    );

    return row ? this.withCharges(row) : null;
  }

  async holding(key: string): Promise<AgentSpend | null> {
    const held = firstOf(
      await this.context.db
        .select({ agentId: agentCharge.agentId, month: agentCharge.month })
        .from(agentCharge)
        .where(eq(agentCharge.key, key)),
    );

    return held
      ? this.of(AgentId.of(held.agentId), SpendingMonth.rehydrate(held.month))
      : null;
  }

  async stoppedAmong(
    agentIds: readonly AgentId[],
    month: SpendingMonth,
  ): Promise<readonly AgentId[]> {
    if (agentIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select({ agentId: agentSpend.agentId })
      .from(agentSpend)
      .where(
        and(
          inArray(
            agentSpend.agentId,
            agentIds.map((each) => each.value),
          ),
          eq(agentSpend.month, month.value),
          eq(agentSpend.stopped, true),
        ),
      );

    return rows.map((row) => AgentId.of(row.agentId));
  }

  async holdsOwnWork(agentId: AgentId, month: SpendingMonth): Promise<boolean> {
    const rows = await this.context.db
      .select({ agentId: agentSpend.agentId })
      .from(agentSpend)
      .where(
        and(
          eq(agentSpend.agentId, agentId.value),
          eq(agentSpend.month, month.value),
          HELD,
        ),
      );

    return rows.length > 0;
  }

  async restingIn(
    month: SpendingMonth,
    max: number,
    after: AgentId | null,
  ): Promise<readonly AgentId[]> {
    const rows = await this.context.db
      .select({ agentId: agentSpend.agentId })
      .from(agentSpend)
      .where(
        and(
          eq(agentSpend.resting, true),
          eq(agentSpend.month, month.value),
          after ? gt(agentSpend.agentId, after.value) : undefined,
        ),
      )
      .orderBy(asc(agentSpend.agentId))
      .limit(max);

    return rows.map((row) => AgentId.of(row.agentId));
  }

  async heldBefore(
    month: SpendingMonth,
    max: number,
  ): Promise<readonly AgentSpend[]> {
    const rows = await this.context.db
      .select()
      .from(agentSpend)
      .where(and(HELD, lt(agentSpend.month, month.value)))
      .limit(max);

    return this.allWithCharges(rows);
  }

  async reservedBefore(
    moment: Date,
    max: number,
    after: OpenCharge | null,
  ): Promise<readonly OpenCharge[]> {
    return this.context.db
      .select({ key: agentCharge.key, at: agentCharge.chargedAt })
      .from(agentCharge)
      .where(
        and(
          eq(agentCharge.state, 'reserved'),
          lt(agentCharge.chargedAt, moment),
          after
            ? or(
                gt(agentCharge.chargedAt, after.at),
                and(
                  eq(agentCharge.chargedAt, after.at),
                  gt(agentCharge.key, after.key),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(asc(agentCharge.chargedAt), asc(agentCharge.key))
      .limit(max);
  }

  async allOf(agentId: AgentId): Promise<readonly AgentSpend[]> {
    const rows = await this.context.db
      .select()
      .from(agentSpend)
      .where(eq(agentSpend.agentId, agentId.value));

    return this.allWithCharges(rows);
  }

  // One after the other, as a transaction has one connection.
  private async allWithCharges(
    rows: readonly (typeof agentSpend.$inferSelect)[],
  ): Promise<readonly AgentSpend[]> {
    const found: AgentSpend[] = [];

    for (const row of rows) {
      found.push(await this.withCharges(row));
    }

    return found;
  }

  async save(saved: AgentSpend): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.storeMonth(saved);

      if (!saved.isDeleted) {
        await this.storeCharges(saved);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async storeMonth(saved: AgentSpend): Promise<void> {
    const written = await this.writeMonth(saved);

    if (written.length === 0) {
      throw new AgentSpendVersionConflictError();
    }
  }

  private async writeMonth(
    saved: AgentSpend,
  ): Promise<readonly { readonly agentId: string }[]> {
    const values = {
      stopped: saved.stopped,
      resting: saved.resting,
      heldSince: saved.heldSince,
      announced: [...saved.announced],
      warned: [...saved.warned],
    };
    const inPlace = and(
      eq(agentSpend.agentId, saved.agentId.value),
      eq(agentSpend.month, saved.month.value),
      eq(agentSpend.version, saved.version),
    );
    const written = { agentId: agentSpend.agentId };

    if (saved.isDeleted) {
      return this.context.db
        .delete(agentSpend)
        .where(inPlace)
        .returning(written);
    }

    return saved.isNew
      ? this.context.db
          .insert(agentSpend)
          .values({
            agentId: saved.agentId.value,
            month: saved.month.value,
            workspaceId: saved.workspaceId.value,
            teamId: saved.teamId.value,
            version: 1,
            ...values,
          })
          .onConflictDoNothing()
          .returning(written)
      : this.context.db
          .update(agentSpend)
          .set({ ...values, version: saved.version + 1 })
          .where(inPlace)
          .returning(written);
  }

  private async storeCharges(saved: AgentSpend): Promise<void> {
    const agentId = saved.agentId.value;
    const keys = saved.charges.map((each) => each.key);

    await this.context.db
      .delete(agentCharge)
      .where(
        and(
          eq(agentCharge.agentId, agentId),
          eq(agentCharge.month, saved.month.value),
          eq(agentCharge.state, 'reserved'),
          ...(keys.length > 0 ? [notInArray(agentCharge.key, keys)] : []),
        ),
      );

    const final = new Set(
      (
        await this.context.db
          .select({ key: agentCharge.key })
          .from(agentCharge)
          .where(
            and(
              eq(agentCharge.agentId, agentId),
              eq(agentCharge.month, saved.month.value),
              ne(agentCharge.state, 'reserved'),
              eq(agentCharge.estimated, false),
            ),
          )
      ).map((each) => each.key),
    );
    // A settled price stays as it is. An estimate gives way to a price that comes late.
    const open = saved.charges.filter((each) => !final.has(each.key));

    if (open.length === 0) {
      return;
    }

    await this.context.db
      .insert(agentCharge)
      .values(
        open.map(({ key, dollars, state, estimated, at }) => ({
          agentId,
          key,
          month: saved.month.value,
          chargedAt: at,
          dollars,
          state,
          estimated,
        })),
      )
      .onConflictDoUpdate({
        target: [agentCharge.agentId, agentCharge.key],
        set: {
          dollars: sql`excluded.dollars`,
          state: sql`excluded.state`,
          estimated: sql`excluded.estimated`,
        },
        setWhere: or(
          eq(agentCharge.state, 'reserved'),
          eq(agentCharge.estimated, true),
        ),
      });
  }

  private async withCharges(
    row: typeof agentSpend.$inferSelect,
  ): Promise<AgentSpend> {
    const charges = await this.context.db
      .select()
      .from(agentCharge)
      .where(
        and(
          eq(agentCharge.agentId, row.agentId),
          eq(agentCharge.month, row.month),
        ),
      )
      .orderBy(asc(agentCharge.chargedAt), asc(agentCharge.key));

    return AgentSpend.rehydrate({
      agentId: AgentId.of(row.agentId),
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      month: SpendingMonth.rehydrate(row.month),
      charges: charges.map(({ key, dollars, state, estimated, chargedAt }) => ({
        key,
        dollars,
        state,
        estimated,
        at: chargedAt,
      })),
      stopped: row.stopped,
      resting: row.resting,
      heldSince: row.heldSince,
      announced: row.announced,
      warned: row.warned,
      version: row.version,
    });
  }
}
