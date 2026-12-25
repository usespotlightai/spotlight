import { Instance } from '@platform/cluster/instance';
import { Leadership } from '@platform/redis/leadership';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import IORedis, { type Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { E2E_REDIS_URL } from './support/live';

const KEY = 'spotlight:leader';

// The control planes that other suites start lead in database 0.
const OWN_DATABASE = 9;

const logger = partial<LoggerPort>({ warn: () => {} });

describe.skipIf(!nonEmpty(E2E_REDIS_URL))('the leader lease on Redis', () => {
  let redis: Redis;

  const server = () =>
    new Leadership(redis, new Instance('http://10.0.0.2:3000'), logger);

  beforeAll(() => {
    redis = new IORedis(E2E_REDIS_URL ?? '', { db: OWN_DATABASE });
  });

  beforeEach(async () => {
    await redis.del(KEY);
  });

  afterAll(async () => {
    await redis.del(KEY);
    await redis.quit();
  });

  it('lets one of the servers that ask at once lead', async () => {
    const servers = Array.from({ length: 5 }, server);

    await Promise.all(servers.map((each) => each.renew()));

    expect(servers.filter((each) => each.held())).toHaveLength(1);
  });

  it('gives the leader 30 seconds more with each renewal, and another server no part of them', async () => {
    const leader = server();
    await leader.renew();
    await redis.pexpire(KEY, 5_000);

    await server().renew();
    expect(await redis.pttl(KEY)).toBeLessThanOrEqual(5_000);

    await leader.renew();
    expect(await redis.pttl(KEY)).toBeGreaterThan(25_000);
  });

  it('lets another server lead only once the lease of one that died has ended', async () => {
    await server().renew();
    const next = server();

    await next.renew();
    expect(next.held()).toBe(false);

    await redis.pexpire(KEY, 1);
    await expect.poll(() => redis.exists(KEY)).toBe(0);
    await next.renew();
    expect(next.held()).toBe(true);
  });

  it('gives back only its own lease when a server stops', async () => {
    const leader = server();
    const other = server();
    await leader.renew();
    await other.renew();

    await other.beforeApplicationShutdown();
    expect(await redis.exists(KEY)).toBe(1);

    await leader.beforeApplicationShutdown();
    expect(await redis.exists(KEY)).toBe(0);
  });
});
