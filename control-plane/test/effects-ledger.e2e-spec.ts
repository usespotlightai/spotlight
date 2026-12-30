import { DrizzleEffects } from '@platform/effects/drizzle-effects';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { Effect } from '@shared-kernel/application/ports/effects.port';
import { performOnce } from '@shared-kernel/application/services/perform-once';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

let database: TestDatabase;
let effects: DrizzleEffects;
let context: DrizzleContext;

beforeAll(async () => {
  database = await openDatabase('effects_ledger');
  effects = new DrizzleEffects(database.db);
  context = new DrizzleContext(database.db);
}, 60_000);

afterAll(async () => {
  await database.close();
});

let next = 0;

const anEffect = (over: Partial<Effect> = {}): Effect => {
  next += 1;

  return {
    scope: `run:run_${next}:tool:linear.comment`,
    key: null,
    request: { issue: 'ENG-12', body: 'Fixed.' },
    ...over,
  };
};

describe('the effects ledger', () => {
  it('lets one caller claim an effect, and tells the others it started', async () => {
    const effect = anEffect();

    const claims = await Promise.all(
      Array.from({ length: 8 }, () => effects.claim(effect)),
    );

    expect(claims.filter((each) => each.state === 'none')).toHaveLength(1);
    expect(claims.filter((each) => each.state === 'started')).toHaveLength(7);
  });

  it('answers a repeat with what the effect stored once it settled', async () => {
    const effect = anEffect();
    await effects.claim(effect);
    await effects.settle(effect, { url: 'https://linear.app/c/1' });

    await expect(effects.claim(effect)).resolves.toEqual({
      state: 'settled',
      result: { url: 'https://linear.app/c/1' },
      sameRequest: true,
    });
  });

  it('tells one request from another by its fingerprint, whatever the order of its fields', async () => {
    const effect = anEffect({ key: 'ENG-12' });
    await effects.claim(effect);
    await effects.settle(effect, 'done');

    await expect(
      effects.find({
        ...effect,
        request: { body: 'Fixed.', issue: 'ENG-12' },
      }),
    ).resolves.toMatchObject({ sameRequest: true });
    await expect(
      effects.find({ ...effect, request: { issue: 'ENG-12', body: 'Other.' } }),
    ).resolves.toMatchObject({ sameRequest: false });
  });

  it('keys an effect by its request where it names no key', async () => {
    const first = anEffect();
    await effects.claim(first);

    await expect(
      effects.claim({ ...first, request: { issue: 'ENG-13', body: 'Fixed.' } }),
    ).resolves.toEqual({ state: 'none' });
  });

  it('names the scopes under a prefix that hold an effect, each once', async () => {
    const own = `run:${next}_scopes:`;
    const push = { scope: `${own}push`, key: 'marked', request: null };
    const comment = {
      scope: `${own}tool:linear.comment`,
      key: 'a',
      request: 1,
    };

    await effects.claim(push);
    await effects.claim(comment);
    await effects.claim({ ...comment, key: 'b' });
    await effects.settle(comment, 'done');
    await effects.claim({
      ...push,
      scope: `run:${next}_scopes_of_another:push`,
    });
    const released = { ...push, scope: `${own}artifact` };
    await effects.claim(released);
    await effects.release(released);

    expect([...(await effects.scopesUnder(own))].sort()).toEqual([
      push.scope,
      comment.scope,
    ]);
    expect(await effects.scopesUnder(`${own}none`)).toEqual([]);
  });

  it('frees a released claim, and never a settled one', async () => {
    const released = anEffect();
    await effects.claim(released);
    await effects.release(released);

    const settled = anEffect();
    await effects.claim(settled);
    await effects.settle(settled, null);
    await effects.release(settled);

    await expect(effects.claim(released)).resolves.toEqual({ state: 'none' });
    await expect(effects.find(settled)).resolves.toMatchObject({
      state: 'settled',
    });
  });

  it('frees only the claim that started then, and keeps one that another caller took since', async () => {
    const effect = anEffect();
    const startedAt = async (): Promise<Date> => {
      const found = await effects.find(effect);

      if (found.state !== 'started') {
        throw new Error(`The effect is ${found.state}`);
      }

      return found.startedAt;
    };
    await effects.claim(effect);
    const first = await startedAt();

    await effects.release(effect, new Date(first.getTime() - 1));
    await expect(effects.find(effect)).resolves.toMatchObject({
      state: 'started',
    });

    await effects.release(effect, first);
    await expect(effects.find(effect)).resolves.toEqual({ state: 'none' });
  });

  it('frees the effects under a scope prefix that started before the cutoff, and keeps the settled ones and the other scopes', async () => {
    next += 1;
    const run = `run:release_${next}:`;
    const started = anEffect({ scope: `${run}tool:pull-request` });
    const settled = anEffect({ scope: `${run}review-comment-reply` });
    const other = anEffect({ scope: `run:release_${next}x:tool:pull-request` });
    await effects.claim(started);
    await effects.claim(settled);
    await effects.settle(settled, 'done');
    await effects.claim(other);

    await effects.releaseStarted(run, new Date(Date.now() - 3_600_000));

    await expect(effects.find(started)).resolves.toMatchObject({
      state: 'started',
    });

    await effects.releaseStarted(run, new Date(Date.now() + 3_600_000));

    await expect(effects.find(started)).resolves.toEqual({ state: 'none' });
    await expect(effects.find(settled)).resolves.toMatchObject({
      state: 'settled',
    });
    await expect(effects.find(other)).resolves.toMatchObject({
      state: 'started',
    });
  });

  it('keeps a claim and a settle that a transaction around them rolls back', async () => {
    const effect = anEffect();

    await expect(
      context.inTransaction(async () => {
        await performOnce(effects, effect, async () => 'commented');
        throw new Error('the task could not be saved');
      }),
    ).rejects.toThrow('the task could not be saved');

    await expect(effects.find(effect)).resolves.toMatchObject({
      state: 'settled',
      result: 'commented',
    });
  });

  it('deletes the effects that started before a time, at most a batch at once', async () => {
    const old = anEffect({ scope: 'run:pruned:tool:linear.comment' });
    await effects.claim(old);
    await effects.settle(old, 'done');

    await effects.prune(new Date(Date.now() + 60_000), 100_000);
    const kept = anEffect();
    await effects.claim(kept);

    await expect(effects.find(old)).resolves.toEqual({ state: 'none' });
    await expect(effects.prune(new Date(0), 10)).resolves.toBe(0);
    await expect(effects.find(kept)).resolves.toMatchObject({
      state: 'started',
    });
  });
});
