import { randomUUID } from 'node:crypto';

import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { DeleteHostHandler } from '@runners/application/commands/handlers/delete-host.handler';
import { HostHeartbeatHandler } from '@runners/application/commands/handlers/host-heartbeat.handler';
import {
  DeleteHostCommand,
  HostHeartbeatCommand,
} from '@runners/application/commands/host.commands';
import type { SandboxUpkeepPort } from '@runners/application/ports/sandbox-upkeep.port';
import { HostOutageLookup } from '@runners/application/services/host-outages.service';
import { WatchHostOutages } from '@runners/application/services/watch-host-outages.service';
import { HostOutage } from '@runners/domain/aggregates/host-outage.aggregate';
import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import { aPullPool } from '@runners/domain/aggregates/runner-pool.fake-spec';
import { HostOutageVersionConflictError } from '@runners/domain/exceptions/host-outage-version-conflict.error';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import {
  aNamedHost,
  minutesAfter,
} from '@runners/domain/services/host-outages.fake-spec';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostOutageId } from '@runners/domain/value-objects/host-outage-id.vo';
import { DrizzleHostOutageLocks } from '@runners/infrastructure/persistence/drizzle/host-outage-locks';
import { DrizzleHostOutageRepository } from '@runners/infrastructure/persistence/drizzle/repositories/host-outage.repository';
import { DrizzleRunnerHostRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner-host.repository';
import { DrizzleRunnerPoolRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner-pool.repository';
import { DrizzleRunnerTrustRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner-trust.repository';
import { HOST_OUTAGE_BEGAN } from '@shared-kernel/application/integration-events/host-outage-began.integration-event';
import { HOST_OUTAGE_ENDED } from '@shared-kernel/application/integration-events/host-outage-ended.integration-event';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ReopenNoticeHandler } from '@work/application/commands/handlers/reopen-notice.handler';
import { ResolveNoticeHandler } from '@work/application/commands/handlers/resolve-notice.handler';
import { ReopenNoticeCommand } from '@work/application/commands/reopen-notice.command';
import { ResolveNoticeCommand } from '@work/application/commands/resolve-notice.command';
import { TellAdminsOfHostOutages } from '@work/application/events/handlers/tell-admins-of-host-outages.handler';
import { NoticeLoader } from '@work/application/services/notice-loader.service';
import { Notices } from '@work/application/services/notices.service';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Notice } from '@work/domain/aggregates/notice.aggregate';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import { DrizzleNoticeRepository } from '@work/infrastructure/persistence/drizzle/repositories/notice.repository';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { eventually } from './support/eventually';

const SINCE = new Date('2026-11-27T20:00:00.000Z');
const RAISED_AT = new Date('2026-11-27T20:05:00.000Z');

let database: TestDatabase;
let context: DrizzleContext;
let outages: DrizzleHostOutageRepository;
let notices: DrizzleNoticeRepository;
let locks: DrizzleHostOutageLocks;
let hosts: DrizzleRunnerHostRepository;
let pools: DrizzleRunnerPoolRepository;
let trusts: DrizzleRunnerTrustRepository;
const dispatched: DomainEvent[] = [];
const events = {
  dispatch: async (each: readonly DomainEvent[]) => {
    dispatched.push(...each);
  },
};

beforeAll(async () => {
  database = await openDatabase('host_outages');
  context = new DrizzleContext(database.db);
  locks = new DrizzleHostOutageLocks(context);
  outages = new DrizzleHostOutageRepository(context, events);
  notices = new DrizzleNoticeRepository(context, events);
  hosts = new DrizzleRunnerHostRepository(context, events);
  pools = new DrizzleRunnerPoolRepository(context, events);
  trusts = new DrizzleRunnerTrustRepository(context, events);
}, 60_000);

afterAll(async () => {
  await database.close();
});

const outageOf = (source: CredentialSource, workspaceId: WorkspaceId) =>
  HostOutage.raise({
    id: HostOutageId.of(randomUUID()),
    workspaceId,
    outage: { source, hosts: ['dev-host'], since: SINCE },
    sourceKey: 'default',
    at: RAISED_AT,
  });

describe('DrizzleHostOutageRepository', () => {
  it('keeps one outage for each pool, with its hosts, and ends it with its event', async () => {
    const workspaceId = WorkspaceId.of(randomUUID());
    const source = CredentialSource.of('pool', randomUUID());
    const outage = outageOf(source, workspaceId);

    await outages.add(outage);
    await expect(outages.add(outageOf(source, workspaceId))).rejects.toThrow(
      HostOutageVersionConflictError,
    );

    const stored = await outages.ofSource(source);

    expect(stored?.id).toEqual(outage.id);
    expect(stored?.hosts).toEqual(['dev-host']);
    expect(stored?.since).toEqual(SINCE);

    if (!stored) {
      throw new Error('expected the stored outage');
    }

    await outages.remove(stored.end(RAISED_AT));

    expect(await outages.ofSource(source)).toBeNull();
    expect(dispatched.map((each) => each.kind)).toContain('host-outage.ended');
    await expect(outages.remove(stored)).rejects.toThrow(
      HostOutageVersionConflictError,
    );
  });

  it('tells a trust from a pool', async () => {
    const workspaceId = WorkspaceId.of(randomUUID());
    const trust = CredentialSource.of('trust', randomUUID());

    await outages.add(outageOf(trust, workspaceId));

    expect((await outages.ofSource(trust))?.source).toEqual(trust);
    expect(
      await outages.ofSource(CredentialSource.of('pool', trust.id)),
    ).toBeNull();
  });
});

describe('DrizzleNoticeRepository, for a notice about the whole workspace', () => {
  it('stores it without a team, and finds it by its workspace and subject only', async () => {
    const workspaceId = WorkspaceId.of(randomUUID());
    const subject = NoticeSubject.of(`host-outage pool:${randomUUID()}`);
    const notice = Notice.create({
      id: NoticeId.of(randomUUID()),
      workspaceId,
      teamId: null,
      addressee: null,
      form: 'advice',
      subject,
      link: NoticeLink.of({ path: 'settings/runners', label: 'Open runners' }),
      externalLink: null,
      wording: NoticeWording.of({
        headline: 'dev-host is offline',
        points: ['Start a host.'],
      }),
      autoResolve: true,
      causeSince: null,
      at: RAISED_AT,
    });
    const about = (inWorkspace: WorkspaceId) =>
      notices.about({
        workspaceId: inWorkspace,
        teamId: null,
        addressee: null,
        form: 'advice',
        subject,
      });

    await notices.add(notice);

    expect((await about(workspaceId))?.id).toEqual(notice.id);
    expect((await about(workspaceId))?.teamId).toBeNull();
    expect((await about(workspaceId))?.autoResolve).toBe(true);
    expect(await about(WorkspaceId.of(randomUUID()))).toBeNull();
  });
});

describe('the notice of a host outage', () => {
  it('refuses an admin who resolves or reopens it, and stays open until the outage ends', async () => {
    const workspaceId = WorkspaceId.of(randomUUID());
    const source = CredentialSource.of('pool', randomUUID());
    const outage = outageOf(source, workspaceId);
    const clock = { now: () => RAISED_AT, sleep: async () => {} };
    const admin = partial<WorkAccess>({
      ...workAccessSeeing(() => false, { admin: true }),
      memberWorkspaceAt: async () => workspaceId,
    });
    const loader = new NoticeLoader(notices, admin);
    const telling = new TellAdminsOfHostOutages(
      new HostOutageLookup(outages),
      new Notices(notices, admin, context, { generate: randomUUID }, clock),
    );
    const noticeOf = () =>
      notices.about({
        workspaceId,
        teamId: null,
        addressee: null,
        form: 'advice',
        subject: NoticeSubject.of(`host-outage ${outage.id.value}`),
      });

    await outages.add(outage);
    await telling.began({
      kind: HOST_OUTAGE_BEGAN,
      outageId: outage.id.value,
      workspaceId: workspaceId.value,
      source: 'pool',
      sourceId: source.id,
      sourceKey: 'default',
      hosts: ['dev-host'],
      since: SINCE.toISOString(),
    });

    const raised = await noticeOf();

    if (!raised) {
      throw new Error('expected the notice of the outage');
    }

    expect(raised.autoResolve).toBe(true);
    await expect(
      new ResolveNoticeHandler(loader, notices, clock).execute(
        new ResolveNoticeCommand(raised.id.value, 'acme', 'user_admin'),
      ),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect((await noticeOf())?.resolvedAt).toBeNull();

    const stored = await outages.ofSource(source);

    if (!stored) {
      throw new Error('expected the stored outage');
    }

    await outages.remove(stored.end(RAISED_AT));
    await telling.ended({
      kind: HOST_OUTAGE_ENDED,
      outageId: outage.id.value,
      workspaceId: workspaceId.value,
      source: 'pool',
      sourceId: source.id,
    });

    expect((await noticeOf())?.resolvedAt).toEqual(RAISED_AT);
    await expect(
      new ReopenNoticeHandler(loader, notices, clock).execute(
        new ReopenNoticeCommand(raised.id.value, 'acme', 'user_admin'),
      ),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect((await noticeOf())?.resolvedAt).toEqual(RAISED_AT);
  });
});

describe('the sweep for host outages', () => {
  it('tells nobody of a pool whose hosts are offline while no work waits for them, and raises the outage once work waits', async () => {
    const pool = aPullPool({ id: PoolId.of(randomUUID()) });
    const host = aNamedHost(`laptop-${randomUUID()}`, { through: pool });
    const queued = { waits: false };
    const sweepAt = (minutes: number) =>
      new WatchHostOutages(
        outages,
        hosts,
        pools,
        trusts,
        {
          waitingIn: async () => ({ couldBeTakenWith: () => queued.waits }),
        },
        locks,
        { generate: randomUUID },
        { now: () => minutesAfter(minutes), sleep: async () => {} },
        partial<LoggerPort>({ error: () => {} }),
      ).sweep();

    await pools.add(pool);
    await hosts.add(host);

    await sweepAt(5);
    await sweepAt(60 * 10);

    expect(await outages.ofSource(host.source)).toBeNull();

    queued.waits = true;
    await sweepAt(60 * 10 + 1);

    expect((await outages.ofSource(host.source))?.hosts).toEqual([
      host.report.name,
    ]);
  });
});

const deleting = (through = hosts) =>
  new DeleteHostHandler(
    partial<WorkspaceAccessPort>({
      permissionsIn: async (workspaceId) => ({
        workspaceId,
        slug: 'acme',
        plans: false,
        configures: false,
        scopes: new Set(['runners'] as const),
        isAdmin: true,
      }),
    }),
    through,
    outages,
    locks,
    { now: () => minutesAfter(30), sleep: async () => {} },
  );
const deleted = (host: RunnerHost, through = hosts) =>
  deleting(through).execute(
    new DeleteHostCommand('acme', host.id.value, actorFor().principal),
  );
const outageAbout = async (host: RunnerHost) => {
  const outage = HostOutage.raise({
    id: HostOutageId.of(randomUUID()),
    workspaceId: host.workspaceId,
    outage: {
      source: host.source,
      hosts: [host.report.name],
      since: minutesAfter(0),
    },
    sourceKey: 'default',
    at: minutesAfter(2),
  });

  await outages.add(outage);

  return outage;
};

describe('deleting a host', () => {
  it('ends the outage of the pool, and resolves its notice, once a person deletes its last host', async () => {
    const pool = aPullPool({ id: PoolId.of(randomUUID()) });
    const host = aNamedHost(`laptop-${randomUUID()}`, { through: pool });
    const clock = { now: () => minutesAfter(30), sleep: async () => {} };
    const admin = partial<WorkAccess>({
      ...workAccessSeeing(() => false, { admin: true }),
      memberWorkspaceAt: async () => host.workspaceId,
    });
    const telling = new TellAdminsOfHostOutages(
      new HostOutageLookup(outages),
      new Notices(notices, admin, context, { generate: randomUUID }, clock),
    );
    const about = {
      outageId: '',
      workspaceId: host.workspaceId.value,
      source: 'pool',
      sourceId: host.source.id,
    } as const;

    await hosts.add(host);
    const outage = await outageAbout(host);
    await telling.began({
      ...about,
      kind: HOST_OUTAGE_BEGAN,
      outageId: outage.id.value,
      sourceKey: 'default',
      hosts: [host.report.name],
      since: minutesAfter(0).toISOString(),
    });

    await expect(deleted(host)).resolves.toEqual({ outcome: 'deleted' });

    expect(await hosts.find(host.id)).toBeNull();
    expect(await outages.ofSource(host.source)).toBeNull();
    expect(dispatched).toContainEqual(
      expect.objectContaining({
        kind: 'host-outage.ended',
        outageId: outage.id,
        at: minutesAfter(30),
      }),
    );

    await telling.ended({
      ...about,
      kind: HOST_OUTAGE_ENDED,
      outageId: outage.id.value,
    });

    expect(
      (
        await notices.about({
          workspaceId: host.workspaceId,
          teamId: null,
          addressee: null,
          form: 'advice',
          subject: NoticeSubject.of(`host-outage ${outage.id.value}`),
        })
      )?.resolvedAt,
    ).toEqual(minutesAfter(30));
  });

  it('keeps the outage while another offline host of the pool is left', async () => {
    const pool = aPullPool({ id: PoolId.of(randomUUID()) });
    const host = aNamedHost(`laptop-${randomUUID()}`, { through: pool });
    const spare = aNamedHost(`spare-${randomUUID()}`, { through: pool });

    await hosts.add(host);
    await hosts.add(spare);
    const outage = await outageAbout(host);

    await deleted(host);

    expect((await outages.ofSource(host.source))?.id).toEqual(outage.id);
  });
});

// Reports the host in through another pool, at a time when it is offline where it is.
const movedTo = (pool: RunnerPool, host: RunnerHost, through = hosts) =>
  new HostHeartbeatHandler(
    {
      authenticate: async () => ({
        source: CredentialSource.ofId(pool.id),
        workspaceId: pool.workspaceId,
        offer: RunnerOffer.none(),
        workingCopies: null,
      }),
    },
    through,
    partial<SandboxUpkeepPort>({ toDrainOn: async () => [] }),
    outages,
    locks,
    { now: () => minutesAfter(30), sleep: async () => {} },
  ).execute(
    new HostHeartbeatCommand(
      { bearer: 'pool-token', trust: undefined },
      host.id.value,
      'boot_2',
      {
        name: host.report.name,
        release: '0.9.0',
        containerRuntime: 'docker',
        capacity: 4,
        running: [],
        images: [
          {
            image: 'ghcr.io/acme/runner:main',
            isDefault: true,
            harnesses: [{ id: 'claude-code', models: [] }],
          },
        ],
      },
      [],
      false,
    ),
  );

const someoneWaitsForALock = async (): Promise<boolean> => {
  const { rows } = await database.db.execute<{ waiting: number }>(sql`
    select count(*)::int as waiting
    from pg_locks
    join pg_stat_activity on pg_stat_activity.pid = pg_locks.pid
    where pg_stat_activity.datname = current_database()
      and pg_locks.locktype = 'advisory'
      and not pg_locks.granted
  `);

  return (rows[0]?.waiting ?? 0) > 0;
};

// After a host left, holds its transaction open until the other one has read the remaining hosts too, or waits for a lock.
class HostsThatLeaveAtOnce extends DrizzleRunnerHostRepository {
  #reads = 0;

  override async servingThrough(
    source: CredentialSource,
  ): Promise<readonly RunnerHost[]> {
    const remaining = await super.servingThrough(source);
    this.#reads += 1;
    await eventually(
      async () => this.#reads >= 2 || (await someoneWaitsForALock()),
    );

    return remaining;
  }
}

describe('two hosts that leave a pool at once', () => {
  const leaves = {
    moves: (host: RunnerHost, through: DrizzleRunnerHostRepository) =>
      movedTo(aPullPool({ id: PoolId.of(randomUUID()) }), host, through),
    'is deleted': (host: RunnerHost, through: DrizzleRunnerHostRepository) =>
      deleted(host, through),
  };

  it.each([
    ['moves', 'moves'],
    ['is deleted', 'is deleted'],
    ['moves', 'is deleted'],
  ] as const)(
    'ends the outage when they are its last: one %s, the other %s',
    async (one, other) => {
      const pool = aPullPool({ id: PoolId.of(randomUUID()) });
      const laptop = aNamedHost(`laptop-${randomUUID()}`, { through: pool });
      const spare = aNamedHost(`spare-${randomUUID()}`, { through: pool });
      const together = new HostsThatLeaveAtOnce(context, events);

      await hosts.add(laptop);
      await hosts.add(spare);
      await outageAbout(laptop);

      const left = await Promise.all([
        leaves[one](laptop, together),
        leaves[other](spare, together),
      ]);

      expect(left.map((each) => each?.outcome)).toEqual(
        [one, other].map((each) => (each === 'moves' ? 'accepted' : 'deleted')),
      );
      expect(await hosts.servingThrough(laptop.source)).toEqual([]);
      expect(await outages.ofSource(laptop.source)).toBeNull();
    },
    30_000,
  );
});

describe('the last host of a pool that leaves while a sweep raises its outage', () => {
  it('leaves no outage open', async () => {
    const pool = aPullPool({ id: PoolId.of(randomUUID()) });
    const host = aNamedHost(`laptop-${randomUUID()}`, { through: pool });
    let isGone = false;

    // Before it adds the outage, the host starts to leave, and is gone or waits for a lock.
    class OutagesAddedLate extends DrizzleHostOutageRepository {
      override async add(outage: HostOutage): Promise<void> {
        if (outage.source.equals(host.source)) {
          leave();
          await eventually(
            async () => isGone || (await someoneWaitsForALock()),
          );
        }

        await super.add(outage);
      }
    }

    let leave = (): void => {};
    const started = new Promise<void>((resolve) => {
      leave = resolve;
    });

    await hosts.add(host);

    // Started here, so that it does not run in the transaction of the sweep.
    const leaving = started.then(async () => {
      await deleted(host);
      isGone = true;
    });
    await new WatchHostOutages(
      new OutagesAddedLate(context, events),
      hosts,
      partial<RunnerPoolRepository>({
        find: async (id) => (id.equals(pool.id) ? pool : null),
      }),
      trusts,
      { waitingIn: async () => ({ couldBeTakenWith: () => true }) },
      locks,
      { generate: randomUUID },
      { now: () => minutesAfter(5), sleep: async () => {} },
      partial<LoggerPort>({ error: () => {} }),
    ).sweep();
    await leaving;

    expect(dispatched).toContainEqual(
      expect.objectContaining({
        kind: 'host-outage.began',
        source: host.source,
      }),
    );
    expect(await hosts.find(host.id)).toBeNull();
    expect(await outages.ofSource(host.source)).toBeNull();
  }, 30_000);
});
