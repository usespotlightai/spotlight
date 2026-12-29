import { Inject, Injectable } from '@nestjs/common';
import { fingerprintOf } from '@platform/effects/fingerprint';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { effect as effectTable } from '@platform/persistence/drizzle/schemas/effect.schema';
import type {
  Effect,
  EffectRecord,
  EffectsPort,
} from '@shared-kernel/application/ports/effects.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, eq, inArray, lt, lte, sql } from 'drizzle-orm';

const CLAIM_TRIES = 3;

const keyOf = (effect: Effect): string =>
  effect.key ?? `request:${fingerprintOf(effect.request)}`;

// The first text after every text that starts with the prefix.
const pastPrefix = (prefix: string): string => {
  if (prefix === '') {
    throw new Error('An empty scope prefix names every effect');
  }

  const last = prefix.charCodeAt(prefix.length - 1);

  // A character past ASCII sorts by its bytes, which the next character code does not follow.
  if (last > 0x7e) {
    throw new Error('A scope prefix ends with an ASCII character');
  }

  return `${prefix.slice(0, -1)}${String.fromCharCode(last + 1)}`;
};

// Pattern operators, so effect_scope_pattern_idx bounds the scan.
const under = (scopePrefix: string) =>
  and(
    sql`${effectTable.scope} ~>=~ ${scopePrefix}`,
    sql`${effectTable.scope} ~<~ ${pastPrefix(scopePrefix)}`,
  );

const matching = (effect: Effect) =>
  and(eq(effectTable.scope, effect.scope), eq(effectTable.key, keyOf(effect)));

const claimOf = (effect: Effect): typeof effectTable.$inferInsert => ({
  scope: effect.scope,
  key: keyOf(effect),
  fingerprint: fingerprintOf(effect.request),
  state: 'started',
});

@Injectable()
export class DrizzleEffects implements EffectsPort {
  constructor(@Inject(DRIZZLE) private readonly root: DrizzleDatabase) {}

  async find(effect: Effect): Promise<EffectRecord> {
    const row = firstOf(
      await this.root
        .select({
          state: effectTable.state,
          fingerprint: effectTable.fingerprint,
          result: effectTable.result,
          startedAt: effectTable.startedAt,
        })
        .from(effectTable)
        .where(matching(effect)),
    );

    if (!row) {
      return { state: 'none' };
    }

    return row.state === 'settled'
      ? {
          state: 'settled',
          result: row.result,
          sameRequest: row.fingerprint === fingerprintOf(effect.request),
        }
      : { state: 'started', startedAt: row.startedAt };
  }

  // Which of these keys are claimed or settled in which of these scopes.
  async known(
    scopes: readonly string[],
    keys: readonly string[],
  ): Promise<readonly { readonly scope: string; readonly key: string }[]> {
    return scopes.length === 0 || keys.length === 0
      ? []
      : this.root
          .select({ scope: effectTable.scope, key: effectTable.key })
          .from(effectTable)
          .where(
            and(
              inArray(effectTable.scope, [...scopes]),
              inArray(effectTable.key, [...keys]),
            ),
          );
  }

  async claim(effect: Effect): Promise<EffectRecord> {
    for (let tried = 0; tried < CLAIM_TRIES; tried += 1) {
      if (await this.inserted(effect)) {
        return { state: 'none' };
      }

      const earlier = await this.find(effect);

      if (earlier.state !== 'none') {
        return earlier;
      }
    }

    // The claim changed hands on each try, so another caller holds it now. Spotlight's clock, not the database's, stands in for when it started: it only has to make the claim too young to look up.
    return { state: 'started', startedAt: new Date() };
  }

  // For claims that nobody else waits for: one that is there already stays, and nobody hears of it.
  async claimAll(effects: readonly Effect[]): Promise<void> {
    if (effects.length > 0) {
      await this.root
        .insert(effectTable)
        .values(effects.map(claimOf))
        .onConflictDoNothing();
    }
  }

  async settle(effect: Effect, result: unknown): Promise<void> {
    await this.root
      .update(effectTable)
      .set({
        state: 'settled',
        result: result ?? null,
        settledAt: sql`now()`,
      })
      .where(and(matching(effect), eq(effectTable.state, 'started')));
  }

  async release(effect: Effect, startedAt?: Date): Promise<void> {
    await this.root
      .delete(effectTable)
      .where(
        and(
          matching(effect),
          eq(effectTable.state, 'started'),
          startedAt && lte(effectTable.startedAt, startedAt),
        ),
      );
  }

  async scopesUnder(scopePrefix: string): Promise<readonly string[]> {
    const found = await this.root
      .selectDistinct({ scope: effectTable.scope })
      .from(effectTable)
      .where(under(scopePrefix));

    return found.map(({ scope }) => scope);
  }

  async releaseStarted(scopePrefix: string, cutoff: Date): Promise<void> {
    await this.root
      .delete(effectTable)
      .where(
        and(
          under(scopePrefix),
          eq(effectTable.state, 'started'),
          lt(effectTable.startedAt, cutoff),
        ),
      );
  }

  async prune(before: Date, limit: number): Promise<number> {
    const old = this.root
      .select({ scope: effectTable.scope, key: effectTable.key })
      .from(effectTable)
      .where(lt(effectTable.startedAt, before))
      .limit(limit);
    const deleted = await this.root
      .delete(effectTable)
      .where(
        inArray(sql`(${effectTable.scope}, ${effectTable.key})`, sql`(${old})`),
      )
      .returning({ key: effectTable.key });

    return deleted.length;
  }

  private async inserted(effect: Effect): Promise<boolean> {
    const claimed = await this.root
      .insert(effectTable)
      .values(claimOf(effect))
      .onConflictDoNothing()
      .returning({ key: effectTable.key });

    return claimed.length > 0;
  }
}
