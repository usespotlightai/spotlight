import type {
  HostOfferAtWork,
  OfferAtWork,
  PoolAtWork,
  RunnerPoolsPort,
} from '@runners/application/ports/runner-pools.port';
import type {
  ProvisionedRunner,
  RunnersPort,
  WorkToProvision,
} from '@runners/application/ports/runners.port';
import type { SandboxesPort } from '@runners/application/ports/sandboxes.port';
import type {
  AwaitingProvisionPort,
  AwaitingQueue,
} from '@runs/application/ports/awaiting-provision.port';
import type {
  ReviewWorkCursor,
  ReviewWorkProvisioningPort,
  WaitingReviewWork,
} from '@runs/application/ports/review-work-provisioning.port';
import type {
  RunWaitsPort,
  WaitingRun,
} from '@runs/application/ports/run-waits.port';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { ProvisionFailures } from '@runs/application/services/provision-failures.service';
import { SettledQueues } from '@runs/application/services/settled-queues';
import { Sweeps } from '@runs/application/services/sweeps';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import {
  type AwaitingRun,
  type ClaimCursor,
  ClaimOrder,
} from '@runs/domain/services/claim-order';
import {
  offerOrder,
  type PoolOnOffer,
  PoolRoom,
  poolChoiceFor,
  waitReasonFor,
} from '@runs/domain/services/pool-choice';
import {
  allowsSecretsOf,
  type WorkNeeds,
} from '@runs/domain/services/pool-fit';
import { ProvisionPlan } from '@runs/domain/services/provision-plan';
import type { WaitReason } from '@runs/domain/value-objects/run-waiting';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type {
  ErrorAbout,
  ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { OutagesPort } from '@shared-kernel/application/ports/outages.port';
import { OncePer } from '@shared-kernel/application/services/once-per';
import { canonicalJson } from '@shared-kernel/domain/canonical-json';
import { firstOf } from '@shared-kernel/domain/item-at';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { ProvisionFailure } from '@shared-kernel/domain/value-objects/provision-failure.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MAX_AT_ONCE = 20;

const PAGE = 200;

const MAX_PAGES = 10;

const NOTED_FOR_MS = 10 * 60_000;

const REPORTED_EVERY_MS = 60 * 60_000;

type Provisioned = 'done' | 'try-another';

type Swept = 'whole-queue' | 'part' | 'none';

type OfferedPool = PoolAtWork & PoolOnOffer;

interface Then {
  readonly failed: (failure: ProvisionFailure) => Promise<unknown>;
  readonly unreserved: () => Promise<unknown>;
}

interface Provisionable {
  readonly key: string;
  readonly ids: Readonly<Record<string, string | undefined>>;
  readonly placement: RunnerPlacement;
  readonly needs: WorkNeeds;
  readonly on: (pool: OfferedPool, last: boolean) => Promise<Provisioned>;
  // A run keeps why it waits, so that the person who ordered it can see it. Review work does not.
  readonly run: { readonly id: RunId; readonly queuedAt: Date } | null;
}

interface Read<Cursor> {
  readonly read: number;
  readonly found: readonly Provisionable[];
  readonly next: Cursor | null;
}

// One kind of waiting work: the runs, or the review work. A page starts at a cursor, and at the head with none. Runs keep why they wait, so their head is read even when no pool has room.
interface Source<Cursor> {
  readonly sweeps: Sweeps<Cursor>;
  readonly page: (from: Cursor | null) => Promise<Read<Cursor>>;
  readonly notesWaits: boolean;
}

const rethrown = (thrown: readonly unknown[]): void => {
  if (thrown.length > 1) {
    throw new AggregateError(thrown, 'Several provisioning attempts threw');
  }

  if (thrown.length === 1) {
    throw thrown[0];
  }
};

const awaitAll = async (
  attempts: readonly Promise<unknown>[],
): Promise<void> => {
  rethrown(
    (await Promise.allSettled(attempts))
      .filter(
        (each): each is PromiseRejectedResult => each.status === 'rejected',
      )
      .map((each): unknown => each.reason),
  );
};

const byWorkspace = <Each extends { readonly workspaceId: WorkspaceId }>(
  all: readonly Each[],
): ReadonlyMap<string, readonly Each[]> => {
  const grouped = new Map<string, Each[]>();

  for (const each of all) {
    const inWorkspace = grouped.get(each.workspaceId.value) ?? [];
    inWorkspace.push(each);
    grouped.set(each.workspaceId.value, inWorkspace);
  }

  return grouped;
};

const withReviewWork = (
  queues: readonly AwaitingQueue[],
  reviewWork: readonly WorkspaceId[],
): readonly AwaitingQueue[] => [
  ...new Map(
    [
      ...reviewWork.map((workspaceId) => ({ workspaceId, fingerprint: null })),
      ...queues,
    ].map((each) => [each.workspaceId.value, each]),
  ).values(),
];

export class ProvisionWork {
  readonly #noted = new OncePer(NOTED_FOR_MS);

  // Each tick reads the head and at most one page past it, for each kind of work.
  readonly #runSweeps = new Sweeps<ClaimCursor>(MAX_PAGES);

  readonly #reviewWorkSweeps = new Sweeps<ReviewWorkCursor>(MAX_PAGES);

  readonly #settled = new SettledQueues();

  readonly #reported = new OncePer(REPORTED_EVERY_MS);

  constructor(
    private readonly runs: RunRepository,
    private readonly awaitingRuns: AwaitingProvisionPort,
    private readonly reviewWork: ReviewWorkProvisioningPort,
    private readonly pools: RunnerPoolsPort,
    private readonly runners: RunnersPort,
    private readonly sandboxes: SandboxesPort,
    private readonly failures: ProvisionFailures,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly waits: RunWaitsPort,
    private readonly harnessKeys: HeldHarnessKeys,
    private readonly reports: ErrorReportsPort,
    private readonly outages: OutagesPort,
  ) {}

  async due(): Promise<void> {
    await this.expired();

    const awaiting = await this.queuesAwaiting();
    const waiting = new Set(awaiting.map((each) => each.workspaceId.value));

    this.#runSweeps.keepOnly(waiting);
    this.#reviewWorkSweeps.keepOnly(waiting);
    this.#settled.keepOnly(waiting);

    const offers = await this.pools.offersIn(
      awaiting.map((each) => each.workspaceId),
    );
    const poolsBy = byWorkspace(
      offers.pools.map((each): OfferedPool => ({
        ...each,
        pool: PoolId.of(each.poolId),
      })),
    );
    const hostsBy = byWorkspace(offers.hostOffers);
    const disabledBy = byWorkspace(offers.disabledPlatformPools);

    // A workspace with no pool to ask still notes why its runs wait, as when only the hosts of a pull pool take them.
    await awaitAll(
      awaiting.map((queue) =>
        this.inWorkspace(
          queue,
          [...(poolsBy.get(queue.workspaceId.value) ?? [])].sort(offerOrder),
          hostsBy.get(queue.workspaceId.value) ?? [],
          disabledBy.get(queue.workspaceId.value) ?? [],
        ),
      ),
    );
  }

  // Every workspace can have the platform pool, so the tick visits only the workspaces with work that waits.
  private async queuesAwaiting(): Promise<readonly AwaitingQueue[]> {
    const [runs, reviewWork] = await Promise.all([
      this.awaitingRuns.queuesAwaiting(this.clock.now()),
      this.reviewWork.workspacesAwaiting(this.clock.now()),
    ]);

    return withReviewWork(runs, reviewWork);
  }

  private async inWorkspace(
    queue: AwaitingQueue,
    pools: readonly OfferedPool[],
    hostOffers: readonly HostOfferAtWork[],
    disabledPlatformPools: readonly OfferAtWork[],
  ): Promise<void> {
    const { workspaceId } = queue;
    const rooms = await Promise.all(
      pools.map(
        async (offered) =>
          [
            offered.pool,
            await this.pools.roomIn(offered.poolId, this.clock.now()),
          ] as const,
      ),
    );
    const imageRooms = pools.flatMap(({ pool, poolId }) =>
      this.pools
        .imageRoomsIn(poolId, this.clock.now())
        .map((each) => ({ pool, ...each })),
    );
    let room = PoolRoom.of(rooms, imageRooms);
    const placed: {
      provisionable: Provisionable;
      fitting: readonly OfferedPool[];
    }[] = [];
    const seen = new Set<string>();
    const waiting: WaitingRun[] = [];
    const place = (provisionable: Provisionable): void => {
      if (seen.has(provisionable.key)) {
        return;
      }

      seen.add(provisionable.key);

      const fitting = poolChoiceFor(
        provisionable.placement,
        pools,
        hostOffers,
        room,
        provisionable.needs,
      );
      const chosen = firstOf(fitting);

      if (!chosen) {
        const cause = waitReasonFor(
          provisionable.placement,
          { pools, hostOffers, disabledPlatformPools },
          provisionable.needs,
        );

        this.unplaced(provisionable, cause.reason);

        if (provisionable.run) {
          waiting.push({
            runId: provisionable.run.id,
            reason: cause.reason,
            quiet: cause.quiet,
            image: cause.image,
            queuedAt: provisionable.run.queuedAt,
          });
        }

        return;
      }

      if (placed.length < MAX_AT_ONCE) {
        room = room.afterTaking(chosen.pool, provisionable.placement.image);
        placed.push({ provisionable, fitting });
      }
    };
    const more = (): boolean => placed.length < MAX_AT_ONCE && room.anyLeft;

    const held = await this.sandboxes.liveKeysIn(
      workspaceId.value,
      this.clock.now(),
    );

    const inputs = canonicalJson({
      queue: queue.fingerprint,
      pools,
      hostOffers: hostOffers.map(canonicalJson).sort(),
      disabledPlatformPools,
      rooms,
      imageRooms,
      held: [...held].sort(),
    });
    const settled = this.#settled.isSettledWith(workspaceId.value, inputs);

    await this.sweep(workspaceId, place, more, {
      sweeps: this.#reviewWorkSweeps,
      notesWaits: false,
      page: async (from: ReviewWorkCursor | null) => {
        const awaiting = await this.reviewWork.awaiting(
          workspaceId,
          this.clock.now(),
          { after: from, max: PAGE },
        );

        return {
          read: awaiting.waiting.length,
          found: awaiting.waiting.map((waiting) =>
            this.provisionableReviewWork(waiting),
          ),
          next: awaiting.next,
        };
      },
    });

    const runsSwept: Swept = settled
      ? 'none'
      : await this.sweep(workspaceId, place, more, {
          sweeps: this.#runSweeps,
          notesWaits: true,
          page: async (from: ClaimCursor | null) => {
            const queued = await this.awaitingRuns.awaiting(
              workspaceId,
              this.clock.now(),
              {
                after: from,
                max: PAGE,
                avoiding: held.map((each) => WorkingCopyKey.parse(each)),
              },
            );

            return {
              read: queued.waiting.length,
              // Runs that inject secrets are read also where nothing has an egress, to note why they wait. Each offer still fits them only with an egress.
              found: ClaimOrder.provisionable(queued, this.clock.now()).map(
                (run) => this.provisionableRun(run),
              ),
              next: ClaimOrder.cursorAfter(queued.waiting),
            };
          },
        });

    await awaitAll(
      placed.map(async ({ provisionable, fitting }) => {
        const thrown: unknown[] = [];

        for (const [at, pool] of fitting.entries()) {
          try {
            if (
              (await provisionable.on(pool, at === fitting.length - 1)) !==
              'try-another'
            ) {
              break;
            }
          } catch (error) {
            thrown.push(error);
          }
        }

        rethrown(thrown);
      }),
    );

    if (settled) {
      return;
    }

    await this.waits.note(waiting, this.clock.now());

    if (runsSwept === 'whole-queue' && placed.length === 0) {
      this.#settled.settle(workspaceId.value, inputs);
    } else {
      this.#settled.forget(workspaceId.value);
    }
  }

  // Reads the head page, then one page past it from where the last tick stopped. A pool can have no run limit, so room alone does not end the reading.
  private async sweep<Cursor>(
    workspaceId: WorkspaceId,
    place: (provisionable: Provisionable) => void,
    more: () => boolean,
    source: Source<Cursor>,
  ): Promise<Swept> {
    if (!more() && !source.notesWaits) {
      return 'none';
    }

    const at = workspaceId.value;
    const head = await source.page(null);

    head.found.forEach(place);

    if (head.read < PAGE || head.next === null) {
      source.sweeps.restart(at);
      return 'whole-queue';
    }

    if (!more()) {
      return 'part';
    }

    const { from, page } = source.sweeps.next(at, head.next);
    const past = await source.page(from);

    past.found.forEach(place);
    source.sweeps.read(at, page, {
      full: past.read === PAGE,
      next: past.next,
    });

    return 'part';
  }

  private async expired(): Promise<void> {
    const now = this.clock.now();

    for (const run of await this.runs.withExpiredReservations(now)) {
      const { reservation } = run;

      if (reservation && run.reservationExpiredAt(now)) {
        await this.onItsOwn(
          run.id.value,
          { runId: run.id.value, workspaceId: run.workspaceId.value },
          now,
          async () =>
            this.failures.failed(
              run.id,
              reservation.runner,
              await this.expiry(reservation.runner, reservation.until),
              now,
            ),
        );
      }
    }

    for (const expired of await this.reviewWork.expired(now)) {
      await this.onItsOwn(
        expired.work.id.value,
        { reviewWorkId: expired.work.id.value },
        now,
        async () =>
          this.reviewWork.failed(
            expired.work,
            expired.runner,
            await this.expiry(expired.runner, expired.until),
            now,
          ),
      );
    }
  }

  // A reservation that cannot be ended must not keep the work of every workspace from its runners. It is tried again at the next tick. An outage would stop them all.
  private async onItsOwn(
    key: string,
    ids: Omit<ErrorAbout, 'source'> & { readonly reviewWorkId?: string },
    now: Date,
    ending: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await ending();
    } catch (error) {
      if (this.outages.isOutage(error)) {
        throw error;
      }

      this.logger.error(
        { ...ids, err: error },
        'Could not end an expired reservation, and goes on with the others',
      );

      if (this.#reported.due(key, now)) {
        const { reviewWorkId: _, ...about } = ids;

        this.reports.report(error, {
          source: 'Ending expired reservations',
          ...about,
        });
      }
    }
  }

  // A runner that goes through the pool's egress reaches Spotlight only when Spotlight authorizes that egress.
  private async expiry(
    runner: RunnerId,
    until: Date,
  ): Promise<ProvisionFailure> {
    return (await this.runners.egressRefused(runner))
      ? ProvisionFailure.egressRefused()
      : ProvisionFailure.expired(until);
  }

  // The log is throttled for each piece of work.
  private unplaced(provisionable: Provisionable, reason: WaitReason): void {
    if (!this.#noted.due(provisionable.key, this.clock.now())) {
      return;
    }

    this.logger.info(
      {
        ...provisionable.ids,
        labels: provisionable.placement.requiredLabels,
        needs: {
          ...provisionable.needs,
          harness: provisionable.needs.harness?.value,
        },
        reason,
      },
      'Did not provision a runner',
    );
  }

  private provisionableRun(queued: AwaitingRun): Provisionable {
    return {
      key: `run:${queued.id.value}`,
      ids: {
        ...queued.tags.value,
        workspaceId: queued.workspaceId.value,
        runId: queued.id.value,
      },
      placement: queued.placement,
      needs: {
        secrets: queued.usesSecrets,
        egress: queued.injectsSecrets,
        reviewWork: false,
        harness: queued.harness,
      },
      on: (pool, last) => this.runOn(queued, pool, last),
      run: { id: queued.id, queuedAt: queued.queuedAt },
    };
  }

  private provisionableReviewWork(waiting: WaitingReviewWork): Provisionable {
    return {
      key: `${waiting.work.kind}:${waiting.work.id.value}`,
      ids: {
        runId: waiting.runId?.value,
        workKind: waiting.work.kind,
        workId: waiting.work.id.value,
      },
      placement: waiting.placement,
      needs: {
        secrets: false,
        egress: false,
        reviewWork: true,
        harness: null,
      },
      on: (pool, last) => this.reviewWorkOn(waiting, pool, last),
      run: null,
    };
  }

  private async runOn(
    queued: AwaitingRun,
    pool: OfferedPool,
    last: boolean,
  ): Promise<Provisioned> {
    const found = await this.runs.findById(queued.id);

    if (!found) {
      return 'done';
    }

    const current = found.wearingHarnessKeys(
      await this.harnessKeys.of(found.workspaceId, found.harness),
    );

    if (!current.provisionableAt(this.clock.now(), pool.egress)) {
      // Keys it took or dropped now change which pools may run it: the next tick offers it to those.
      if (current !== found) {
        await this.savedUnlessChanged(current);
      }
      return 'done';
    }

    // Its row said that it uses no secrets, as an earlier Spotlight writes it during a deploy, or it took a harness key now. Saving it corrects the row, and the next tick offers it only to pools that may take it.
    if (!allowsSecretsOf(pool, current)) {
      await this.savedUnlessChanged(current);
      return 'done';
    }

    const runnerId = RunnerId.of(this.ids.generate());
    const reserved = current.reservedFor(
      runnerId,
      pool.pool,
      this.clock.now(),
      pool.egress,
    );
    const { reservation } = reserved;

    if (!reservation) {
      return 'done';
    }

    try {
      await this.runs.save(reserved);
    } catch (error) {
      if (error instanceof RunVersionConflictError) {
        return 'done';
      }

      throw error;
    }

    return this.attempted(
      () =>
        this.provisioned(pool, runnerId, {
          work: { kind: 'run', id: reserved.id.value },
          tags: reserved.tags.value,
          placement: reserved.placement,
          usesSecrets: reserved.usesSecrets,
          needsEgress: reserved.injectsSecrets,
          claimBy: reservation.until,
        }),
      {
        failed: (failure) =>
          this.failures.failed(
            reserved.id,
            runnerId,
            failure,
            this.clock.now(),
          ),
        unreserved: () => this.failures.unreserved(reserved.id, runnerId),
      },
      last,
    );
  }

  private async reviewWorkOn(
    waiting: WaitingReviewWork,
    pool: OfferedPool,
    last: boolean,
  ): Promise<Provisioned> {
    const runnerId = RunnerId.of(this.ids.generate());
    const until = await this.reviewWork.reserve(
      waiting.work,
      runnerId,
      pool.pool,
      this.clock.now(),
    );

    if (!until) {
      return 'done';
    }

    return this.attempted(
      () =>
        this.provisioned(pool, runnerId, {
          work:
            waiting.work.kind === 'check'
              ? {
                  kind: 'check',
                  id: waiting.work.id.value,
                  runId: waiting.runId,
                }
              : { kind: 'diff', id: waiting.work.id.value },
          tags: {},
          placement: waiting.placement,
          usesSecrets: false,
          needsEgress: false,
          claimBy: until,
        }),
      {
        failed: (failure) =>
          this.reviewWork.failed(
            waiting.work,
            runnerId,
            failure,
            this.clock.now(),
          ),
        unreserved: () => this.reviewWork.unreserve(waiting.work, runnerId),
      },
      last,
    );
  }

  private provisioned(
    pool: PoolAtWork,
    runnerId: RunnerId,
    reserved: {
      readonly work: WorkToProvision;
      readonly tags: Readonly<Record<string, string>>;
      readonly placement: RunnerPlacement;
      readonly usesSecrets: boolean;
      readonly needsEgress: boolean;
      readonly claimBy: Date;
    },
  ): Promise<ProvisionedRunner> {
    return this.runners.provision(
      {
        poolId: pool.poolId,
        runnerId,
        work: reserved.work,
        tags: reserved.tags,
        labels: reserved.placement.requiredLabels,
        image: reserved.placement.image?.value ?? null,
        usesSecrets: reserved.usesSecrets,
        needsEgress: reserved.needsEgress,
        claimBy: reserved.claimBy,
      },
      this.clock.now(),
    );
  }

  private async attempted(
    provisioning: () => Promise<ProvisionedRunner>,
    then: Then,
    last: boolean,
  ): Promise<Provisioned> {
    let provisioned: ProvisionedRunner;

    try {
      provisioned = await provisioning();
    } catch (error) {
      await then.unreserved().catch((released: unknown) => {
        throw new AggregateError(
          [error, released],
          'Provisioning threw, and so did releasing its reservation',
        );
      });
      throw error;
    }

    return this.answered(provisioned, then, last);
  }

  private async answered(
    provisioned: ProvisionedRunner,
    then: Then,
    last: boolean,
  ): Promise<Provisioned> {
    const next = ProvisionPlan.after(provisioned.outcome, last);

    if (next === 'done') {
      return 'done';
    }

    if (next === 'record-failure' && provisioned.outcome === 'failed') {
      await then.failed(
        ProvisionFailure.of(provisioned.kind, provisioned.detail),
      );
      return 'done';
    }

    await then.unreserved();
    return 'try-another';
  }

  private async savedUnlessChanged(run: Run): Promise<void> {
    try {
      await this.runs.save(run);
    } catch (error) {
      if (!(error instanceof RunVersionConflictError)) {
        throw error;
      }
    }
  }
}
