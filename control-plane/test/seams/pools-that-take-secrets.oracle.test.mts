// Which pool starts a run that uses secrets, and whether its runner gets the real values, also when the pool changes in between.
//
//   a run with a secret in its sandbox; the platform pool without permission      // → waits: the operator does not allow it
//   the same run; an own push pool with no egress                                 // → starts: a real value needs no egress
//   a run whose secret egress injects; the pool loses its egress before the start // → fails
//   an earlier Spotlight starts a run on the platform pool without permission      // → the runner gets no value, and the run waits
//   the deployment unsets the platform provisioner after the runner claimed        // → the runner gets no value, and no pool matches the run
//   the operator takes the permission away after egress fetched the secrets        // → egress may not keep them, and gets a refusal when it asks again
import type { PlatformPoolSettings } from '@runners/application/ports/platform-pool-settings.port';
import type { ProvisionCallsPort } from '@runners/application/ports/provision-calls.port';
import type { ProvisionSecretsPort } from '@runners/application/ports/provision-secrets.port';
import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type {
  RunnerEgressPort,
  SharedEgressAuthentication,
} from '@runners/application/ports/runner-egress.port';
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import type { SandboxesPort } from '@runners/application/ports/sandboxes.port';
import { FullPools } from '@runners/application/services/full-pools';
import { RunnerClaimants } from '@runners/application/services/runner-claimants.service';
import { RunnerPools } from '@runners/application/services/runner-pools.service';
import { Runners } from '@runners/application/services/runners.service';
import { UnreadyImages } from '@runners/application/services/unready-images';
import { anEgress } from '@runners/domain/aggregates/egress.fake-spec';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aHost,
  aPlatformPool,
  aPullPool,
  aPushPool,
  aTrust,
  hashOf,
  secretOf,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { EgressRepository } from '@runners/domain/repositories/egress.repository';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';
import { EgressUrl } from '@runners/domain/value-objects/egress-url.vo';
import { ProvisionUrl } from '@runners/domain/value-objects/provision-url.vo';
import { RunnerLabels } from '@runners/domain/value-objects/runner-labels.vo';
import { RevealSandboxEnvHandler } from '@runs/application/commands/handlers/reveal-sandbox-env.handler';
import { RevealSandboxEnvCommand } from '@runs/application/commands/runner.commands';
import type { ReviewWorkProvisioningPort } from '@runs/application/ports/review-work-provisioning.port';
import type { ReviewWorkPort } from '@runs/application/ports/review-work.port';
import { ActiveRunsQuery } from '@runs/application/queries/egress.queries';
import { ActiveRunsHandler } from '@runs/application/queries/handlers/active-runs.handler';
import { ClaimsTaken } from '@runs/application/services/claims-taken.service';
import { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { ProvisionFailures } from '@runs/application/services/provision-failures.service';
import { ProvisionWork } from '@runs/application/services/provision-work.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { Credential } from '@secrets/application/contracts/credential.contract';
import type { RunGrantsPort } from '@secrets/application/ports/run-grants.port';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// How a secret reaches the runner of a run. Egress injects a secret, and a harness key that the workspace holds; the runner only gets a stand-in. A secret in the sandbox reaches the runner as its real value, without egress. A key taken late is one that the workspace takes while the run waits.
const WAYS = [
  'injected',
  'harness key',
  'harness key taken late',
  'in the sandbox',
] as const;

type Way = (typeof WAYS)[number];

const USES: readonly (readonly Way[])[] = [
  [],
  ...WAYS.map((way) => [way]),
  ['injected', 'in the sandbox'],
  ['harness key', 'in the sandbox'],
  ['harness key taken late', 'in the sandbox'],
];

type Pool =
  | {
      readonly kind: 'platform';
      readonly egress: boolean;
      readonly permission: boolean;
      // The deployment sets the platform provisioner. While it sets none, Spotlight keeps the pool as it is.
      readonly set: boolean;
    }
  | { readonly kind: 'own'; readonly egress: boolean }
  // Disabled, as the operator does to the platform pool, or deleted, as a workspace does to its own.
  | { readonly kind: 'gone'; readonly of: 'own' }
  | {
      readonly kind: 'gone';
      readonly of: 'platform';
      readonly set: boolean;
    };

const PLATFORM: readonly Pool[] = [
  ...[false, true].flatMap((egress) =>
    [false, true].map((permission): Pool => ({
      kind: 'platform',
      egress,
      permission,
      set: true,
    })),
  ),
  ...[false, true].map((egress): Pool => ({
    kind: 'platform',
    egress,
    permission: true,
    set: false,
  })),
  { kind: 'gone', of: 'platform', set: true },
  { kind: 'gone', of: 'platform', set: false },
];

const OWN: readonly Pool[] = [
  { kind: 'own', egress: false },
  { kind: 'own', egress: true },
  { kind: 'gone', of: 'own' },
];

const HOSTS = [
  'no host',
  'a host of a pull pool',
  'a host of a trust',
] as const;

interface History {
  readonly uses: readonly Way[];
  readonly hosts: (typeof HOSTS)[number];
  // The push pool when Spotlight chooses it, and from the start of the runner on.
  readonly chosen: Pool;
  readonly started: Pool;
  // The pool when the runner asks for the real values.
  readonly asked: Pool;
  // What an earlier Spotlight, still running during a deploy, did before this one looks: it wrote the row of the run, which does not say that the run uses secrets, or it also started a runner for it. It asks for permission only for the secrets that egress injects.
  readonly earlier: 'nothing' | 'wrote the row' | 'started a runner';
  // The pool changes while the values for the first fetch of egress are read, and not after that fetch.
  readonly whileRead: boolean;
}

const throughEgress = (uses: readonly Way[]): boolean =>
  uses.some((way) => way !== 'in the sandbox');

// The platform pool while the deployment sets no platform provisioner.
const lacksProvisioner = (pool: Pool): boolean => 'set' in pool && !pool.set;

// Whether the pool can start a runner at all, whatever the run needs.
const isThere = (pool: Pool): pool is Exclude<Pool, { kind: 'gone' }> =>
  pool.kind === 'own' || (pool.kind === 'platform' && pool.set);

// The pool a moment later: as it was, with its permission changed, without the platform provisioner, or gone.
const later = (pool: Pool): readonly Pool[] =>
  !isThere(pool)
    ? [pool]
    : [
        pool,
        ...(pool.kind === 'platform'
          ? [
              { ...pool, permission: !pool.permission },
              { ...pool, set: false },
              { kind: 'gone', of: 'platform', set: true } as const,
              { kind: 'gone', of: 'platform', set: false } as const,
            ]
          : [{ kind: 'gone', of: 'own' } as const]),
      ];

const AFTER_THE_FETCH: readonly History[] = USES.flatMap((uses) =>
  HOSTS.flatMap((hosts) =>
    [PLATFORM, OWN].flatMap((states) =>
      states.flatMap((chosen) =>
        states.flatMap((started) =>
          later(started).flatMap((asked) =>
            (['nothing', 'wrote the row', 'started a runner'] as const)
              .filter(
                (earlier) =>
                  earlier !== 'started a runner' ||
                  (chosen === started &&
                    hosts === 'no host' &&
                    uses.includes('in the sandbox') &&
                    !uses.includes('harness key taken late')),
              )
              .map((earlier) => ({
                uses,
                hosts,
                chosen,
                started,
                asked,
                earlier,
                whileRead: false,
              })),
          ),
        ),
      ),
    ),
  ),
);

const HISTORIES: readonly History[] = [
  ...AFTER_THE_FETCH,
  // Only for a pool that may use them: for another one no values are read.
  ...AFTER_THE_FETCH.filter(
    ({ uses, hosts, chosen, started, asked, earlier }) =>
      throughEgress(uses) &&
      hosts === 'no host' &&
      earlier === 'nothing' &&
      chosen === started &&
      asked !== started &&
      isThere(started) &&
      started.egress &&
      (started.kind === 'own' || started.permission),
  ).map((history) => ({ ...history, whileRead: true })),
];

type Fetch =
  | 'values'
  | 'nothing'
  | 'refused, as the operator does not let the pool use secrets'
  | 'refused, and not said why or for which hosts';

const REFUSED: Fetch =
  'refused, as the operator does not let the pool use secrets';

interface Outcome {
  // The look at the queue in which the pool started the run. Null: in none.
  readonly look: number | null;
  // The pool may not use secrets as the runner asks for the real values, or the deployment sets no platform provisioner. The runner gets none and ends, and the run waits again on this attempt.
  readonly backOn: number | null;
  // What the runner of the pool gets otherwise: real values, and whether egress injects others.
  readonly gets: {
    readonly values: boolean;
    readonly standIns: boolean;
    readonly egress: boolean;
  } | null;
  // What the shared egress gets when it fetches the secrets of the run right after the claim, whether it may keep them once the pool changed, and what it gets when it fetches again then. A refusal names the hosts of the secrets and why. Null: no pool started the run.
  readonly injects: {
    readonly first: Fetch;
    readonly kept: boolean;
    readonly later: Fetch;
  } | null;
  // The pool lost the egress that the run needs just before the start. The run fails and is not tried again.
  readonly fails: boolean;
  // Why the run waits after the last look, when no pool started it.
  readonly waits: string | null;
}

const serves = (pool: Pool, uses: readonly Way[]): boolean =>
  isThere(pool) && (pool.egress || !throughEgress(uses));

const isAllowed = (pool: Pool, uses: readonly Way[]): boolean =>
  pool.kind !== 'platform' || pool.permission || uses.length === 0;

const fetchedFrom = (pool: Pool, uses: readonly Way[]): Fetch => {
  if (!throughEgress(uses)) {
    return 'nothing';
  }

  return isAllowed(pool, uses) && !lacksProvisioner(pool) ? 'values' : REFUSED;
};

// A change while the values are read comes in time to refuse them.
const fetchedFirst = ({ uses, started, asked, whileRead }: History): Fetch =>
  fetchedFrom(whileRead ? asked : started, uses);

const startedOn = (history: History, look: number): Outcome => {
  const { uses, started, asked } = history;

  return uses.includes('in the sandbox') &&
    (lacksProvisioner(asked) ||
      (asked.kind === 'platform' && !asked.permission))
    ? {
        look,
        backOn: 1,
        gets: null,
        // The run waits again, so its runner has nothing to fetch for.
        injects: {
          first: fetchedFirst(history),
          kept: false,
          later: 'nothing',
        },
        fails: false,
        waits: lacksProvisioner(asked)
          ? 'no-pool-matches'
          : 'platform-pool-not-allowed',
      }
    : {
        look,
        backOn: null,
        gets: {
          values: uses.includes('in the sandbox'),
          standIns: throughEgress(uses),
          egress: started.kind !== 'gone' && started.egress,
        },
        injects: {
          first: fetchedFirst(history),
          kept: fetchedFrom(asked, uses) !== REFUSED,
          later: fetchedFrom(asked, uses),
        },
        fails: false,
        waits: null,
      };
};

const expectedOf = (history: History): Outcome => {
  const { uses, hosts, chosen, started, earlier } = history;

  // The earlier Spotlight does not see the real values.
  if (
    earlier === 'started a runner' &&
    serves(started, uses) &&
    isAllowed(
      started,
      uses.filter((way) => way !== 'in the sandbox'),
    )
  ) {
    return startedOn(history, 0);
  }

  const takes = (pool: Pool, needed = uses): boolean =>
    serves(pool, needed) && isAllowed(pool, needed);
  const hasHost = hosts !== 'no host';

  // A host takes the work before the platform pool does, so Spotlight looks at an own pool only.
  if (!hasHost || chosen.kind === 'own' || started.kind === 'own') {
    // Spotlight chose the pool for its egress, and the pool names none when the runner starts.
    if (takes(chosen) && isThere(started) && !serves(started, uses)) {
      return {
        look: null,
        backOn: null,
        gets: null,
        injects: null,
        fails: true,
        waits: null,
      };
    }

    if (takes(started)) {
      return startedOn(history, takes(chosen) ? 1 : 2);
    }
  }

  // Spotlight puts a key that the workspace took late on the run once a pool could take the run as its row says it is.
  const before = uses.filter((way) => way !== 'harness key taken late');
  const written =
    earlier !== 'nothing'
      ? before.filter((way) => way !== 'in the sandbox')
      : before;
  const isPicked = takes(chosen, written) || takes(started, written);
  const known = isPicked ? uses : before;
  const isOff =
    started.kind === 'gone' && started.of === 'platform' && started.set;
  const unserved =
    isOff && !throughEgress(known)
      ? 'platform-pool-disabled'
      : 'no-pool-matches';
  const reason = serves(started, known)
    ? 'platform-pool-not-allowed'
    : unserved;

  return {
    look: null,
    backOn: null,
    gets: null,
    injects: null,
    fails: false,
    waits: hasHost ? 'hosts-pull' : reason,
  };
};

const HOST = 'api.example.com';

// The refusal says who does not allow it, and what.
const SAYS_WHY = ['operator', 'platform pool', 'secrets'];

const START = Date.UTC(2026, 11, 20);
const HOUR = 60 * 60_000;
const LOOKS = 3;

const WORKSPACE = WorkspaceId.of('ws_1');

const KEY = SecretName.of('CLAUDE_CODE_OAUTH_TOKEN');

const PROVISIONER: PlatformPoolSettings = {
  url: ProvisionUrl.of('https://platform.example.com/runs'),
  secret: secretOf('p'),
  images: null,
  startsDisabled: false,
  allows: {},
  labels: RunnerLabels.of([]),
  egress: null,
};

const poolOf = (pool: Pool): RunnerPool => {
  switch (pool.kind) {
    case 'platform':
      return aPlatformPool({
        egress: pool.egress ? EgressReference.platform() : null,
        allows: { allowsSecrets: pool.permission },
      });
    case 'own':
      return aPushPool({
        egress: pool.egress ? EgressReference.to(anEgress().id) : null,
      });
    case 'gone':
      return pool.of === 'platform'
        ? aPlatformPool({ disabled: true, allows: { allowsSecrets: true } })
        : aPushPool().delete(changeActorIn());
  }
};

const isProvisionerSet = (pool: Pool): boolean => !lacksProvisioner(pool);

const queued = (uses: readonly Way[]): Run => {
  const run = Run.enqueue({
    id: RunId.of('run_1'),
    workspaceId: WORKSPACE,
    harness: HarnessId.of('claude-code'),
    ...orderedFor.holdingTurn('task_1', 0),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'Fix the queue.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
      ...(uses.includes('injected')
        ? { injectedSecrets: ['LINEAR_API_KEY'] }
        : {}),
      ...(uses.includes('in the sandbox')
        ? { sandboxEnv: [{ variable: 'APP_KEY', secret: 'DEV_APP_KEY' }] }
        : {}),
    }),
  });

  return uses.includes('harness key') ? run.wearingHarnessKeys([KEY]) : run;
};

const awaitingRowOf = (run: Run) => ({
  id: run.id,
  workspaceId: run.workspaceId,
  priority: run.priority,
  createdAt: run.createdAt,
  queuedAt: run.queuedAt,
  state: run.state,
  claimableFrom: run.requeueCount.claimableFrom,
  reserved: run.reservation !== null,
  provisioning: run.provisioning,
  tags: run.tags,
  placement: run.placement,
  harness: run.harness,
  usesSecrets: run.usesSecrets,
  injectsSecrets: run.injectsSecrets,
  exclusive: run.policy.exclusive,
  requester: run.requester,
});

const walked = async (whole: History): Promise<Outcome> => {
  let history = whole;
  const { uses, hosts } = history;
  let now = new Date(START);
  let pool = poolOf(history.chosen);
  let isSet = isProvisionerSet(history.chosen);
  const become = (next: Pool): void => {
    pool = poolOf(next);
    isSet = isProvisionerSet(next);
  };
  let run = queued(uses);
  let row = {
    ...awaitingRowOf(run),
    ...(history.earlier === 'nothing' ? {} : { usesSecrets: false }),
  };
  let ids = 0;
  let saves = 0;
  let waits: string | null = null;
  // Whether each call to a provision URL names an egress for the runner.
  const calls: boolean[] = [];
  const stored = new Map<string, Runner>();
  const clock = { now: () => now, sleep: async () => {} };
  const pulled =
    hosts === 'a host of a pull pool'
      ? [aPullPool({ id: PoolId.of('pool_hosts'), labels: [] })]
      : [];
  const trusts = hosts === 'a host of a trust' ? [aTrust({ labels: [] })] : [];
  const sources = [...pulled, ...trusts];
  const keep = async (runner: Runner): Promise<void> => {
    stored.set(runner.id.value, runner);
  };
  const fullPools = new FullPools();
  const unreadyImages = new UnreadyImages();
  const pools = partial<RunnerPoolRepository>({
    inWorkspaces: async () => [pool, ...pulled],
    find: async () => (pool.isDeleted ? null : pool),
    // The pool changes after Spotlight chose it and before the runner starts.
    findForStart: async () => {
      become(history.started);
      return pool.isDeleted ? null : pool;
    },
  });
  const trusted = partial<RunnerTrustRepository>({
    inWorkspaces: async () => trusts,
  });
  const reporting = partial<RunnerHostRepository>({
    inWorkspaces: async () =>
      sources.map((through) => aHost({ through, at: now })),
  });
  const runners = partial<RunnerRepository>({
    aliveIn: async () => [],
    add: keep,
    save: keep,
    find: async (id) => stored.get(id.value) ?? null,
  });
  const placements = partial<SandboxPlacementsPort>({
    idleInPool: async () => [],
  });
  const runs = partial<RunRepository>({
    findById: async () => run,
    findLocked: async () => run,
    save: async (saved: Run) => {
      saved.pullEvents();
      run = saved;
      row = awaitingRowOf(saved);
      saves += 1;
    },
    withExpiredReservations: async () => [],
  });
  const provisioning = new Runners(
    pools,
    trusted,
    reporting,
    runners,
    partial<SandboxRepository>({}),
    placements,
    partial<EgressRepository>({ find: async () => anEgress() }),
    partial<ProvisionCallsPort>({
      call: async ({ egress }) => {
        calls.push(egress !== null);
        return { outcome: 'accepted' };
      },
    }),
    partial<ProvisionSecretsPort>({ decrypt: async () => secretOf('s') }),
    {
      insecureAllowed: false,
      platformEgress: {
        url: EgressUrl.of('https://egress.usespotlight.ai'),
        tokenHash: hashOf('9'),
      },
      get platformPool() {
        return isSet ? PROVISIONER : null;
      },
    },
    {
      issue: () => ({ token: 'one-run-token', hash: 'c'.repeat(64) }),
      hash: () => 'c'.repeat(64),
    },
    { generate: () => 'unused' },
    { inTransaction: async (work) => work() },
    partial<LoggerPort>({}),
    fullPools,
    unreadyImages,
    clock,
  );
  const provisioner = new ProvisionWork(
    runs,
    {
      awaiting: async (_workspace, at) => ({
        waiting: run.provisionableAt(at, true) ? [row] : [],
        leasedRequesters: [],
      }),
      queuesAwaiting: async (at) =>
        run.provisionableAt(at, true)
          ? [
              {
                workspaceId: WORKSPACE,
                fingerprint: { runs: `run_1:${saves}`, leasedRequesters: '' },
              },
            ]
          : [],
    },
    partial<ReviewWorkProvisioningPort>({
      awaiting: async () => ({ waiting: [], next: null }),
      expired: async () => [],
      workspacesAwaiting: async () => [],
    }),
    new RunnerPools(
      pools,
      trusted,
      runners,
      placements,
      partial<RunnerAuthenticatorPort>({}),
      {
        get platformPoolSet() {
          return isSet;
        },
        platformEgressSet: true,
        platformImages: null,
      },
      reporting,
      clock,
      fullPools,
      unreadyImages,
    ),
    provisioning,
    partial<SandboxesPort>({ liveKeysIn: async () => [] }),
    new ProvisionFailures(runs),
    { generate: () => `runner_${++ids}` },
    clock,
    partial<LoggerPort>({ info: () => {} }),
    {
      note: async (waiting) => {
        waits = waiting[0]?.reason ?? null;
      },
      clear: async () => {},
    },
    partial<HeldHarnessKeys>({
      of: async () =>
        uses.some((way) => way.startsWith('harness key')) ? [KEY] : [],
    }),
    entriesApart(() => clock.now()).apart,
  );

  const claimants = new RunnerClaimants(runners, pools, trusted, {
    get platformPoolSet() {
      return isSet;
    },
  });
  const reveal = new RevealSandboxEnvHandler(
    runs,
    claimants,
    {
      reveal: async ({ sandboxEnv }) => ({
        variables: sandboxEnv.map(({ variable }) => ({
          name: variable,
          value: Credential.of('a real value'),
        })),
        denied: [],
      }),
    },
    new ClaimsTaken(
      runs,
      partial<ReviewWorkPort>({}),
      provisioning,
      clock,
      partial<LoggerPort>({ info: () => {} }),
      partial<RunGrantsPort>({ handedBack: async () => {} }),
      { inTransaction: (work) => work() },
    ),
    clock,
  );

  const fetches = new EgressSecretFetches(
    runs,
    {
      fetchSecrets: async ({ injectedSecrets }, whileHeld) => {
        if (history.whileRead) {
          become(history.asked);
        }

        return (await whileHeld(async () => {}))
          ? {
              secrets: injectedSecrets.map((secret) => ({
                secret,
                host: HOST,
                location: 'header',
                name: 'authorization',
                prefix: '',
                sealed: 'a sealed value',
              })),
              denied: [],
            }
          : null;
      },
    },
    partial<RunGrantsPort>({}),
    { hosts: () => [] },
    claimants,
    {
      boundIn: async (_workspace, names) =>
        names.map((name) => ({
          name,
          bindings: [
            {
              host: HOST,
              location: 'header',
              name: 'authorization',
              sent: name,
            },
          ],
          awaitingValue: false,
          allowsSandbox: false,
        })),
    },
    { inTransaction: (work) => work() },
  );
  const authorizedFor = (runner: RunnerId): SharedEgressAuthentication => ({
    egressId: 'spotlight',
    runnerId: runner.value,
    workspaceId: WORKSPACE.value,
    work: { kind: 'run', id: run.id.value },
  });
  const fetchedBy = async (runner: RunnerId): Promise<Fetch> => {
    const { secrets, denied, bound } = await fetches.fetchFor(
      { ...authorizedFor(runner), sharedEgress: 'spotlight' },
      'the key of the egress',
    );

    if (secrets.length > 0) {
      return 'values';
    }

    if (denied.length === 0) {
      return 'nothing';
    }

    return denied.every(({ reason }) =>
      SAYS_WHY.every((word) => reason.includes(word)),
    ) && bound.some((host) => host === HOST)
      ? REFUSED
      : 'refused, and not said why or for which hosts';
  };
  const keptBy = async (runner: RunnerId): Promise<boolean> => {
    const checked = await new ActiveRunsHandler(
      partial<RunnerEgressPort>({
        sharedWith: async () => ({ egressId: 'spotlight' }),
        authorizeRunner: async () => authorizedFor(runner),
      }),
      fetches,
      partial<ReviewWorkPort>({}),
      clock,
    ).execute(new ActiveRunsQuery('egress-token', ['proxy-credential']));

    return checked.outcome === 'checked' && checked.active.length === 1;
  };

  if (history.earlier === 'started a runner') {
    const id = RunnerId.of('runner_earlier');
    const needs = run.injectsSecrets;

    if (
      isSet &&
      !pool.isDeleted &&
      !pool.isDisabled &&
      (pool.offersEgress(true) || !needs) &&
      (pool.allowsSecrets || !needs)
    ) {
      run = run.reservedFor(id, pool.id, now, needs);
      await provisioning.provision(
        {
          poolId: pool.id.value,
          runnerId: id,
          work: { kind: 'run', id: run.id.value },
          tags: {},
          labels: [],
          image: null,
          usesSecrets: needs,
          needsEgress: needs,
          claimBy: new Date(START + HOUR),
        },
        now,
      );
    }
  }

  for (let look = 0; look <= LOOKS; look += 1) {
    now = new Date(START + look * HOUR);
    if (look > 0) {
      await provisioner.due();
      become(history.started);
    }

    const runner = run.reservation?.runner;

    if (runner && calls.length > 0) {
      run = run.claim(
        {
          runner,
          workspaceId: WORKSPACE,
          source: null,
        },
        now,
      );
      await provisioning.claim(runner, { kind: 'run', id: run.id.value }, now);

      const first = await fetchedBy(runner);

      become(history.asked);

      const answer = await reveal
        .execute(new RevealSandboxEnvCommand(run.id.value, runner.value, 1))
        .catch((error: unknown) => {
          if (error instanceof ApplicationError && error.kind === 'conflict') {
            return null;
          }
          throw error;
        });
      const injects = {
        first,
        kept: await keptBy(runner),
        later: await fetchedBy(runner),
      };

      if (!answer) {
        const isPutBack =
          run.state === 'queued' &&
          run.reservation === null &&
          stored.get(runner.value)?.hasEnded === true;

        // The next look at the queue finds the pool as it was when the runner asked.
        history = { ...history, started: history.asked };
        now = new Date(now.getTime() + HOUR);
        await provisioner.due();

        return {
          look,
          backOn: isPutBack ? run.attempt.number : null,
          gets: null,
          injects,
          fails: run.state === 'failed',
          waits,
        };
      }

      return {
        look,
        backOn: null,
        gets: {
          values: answer.variables.length > 0,
          standIns: run.injectedSecretsFor(runner).length > 0,
          egress: calls.length === 1 && calls[0],
        },
        injects,
        fails: false,
        waits: null,
      };
    }
  }

  return {
    look: null,
    backOn: null,
    gets: null,
    injects: null,
    fails: run.state === 'failed',
    waits,
  };
};

const nameOf = (pool: Pool): string => {
  switch (pool.kind) {
    case 'platform':
      return `the platform pool with${pool.egress ? '' : 'out'} egress and with${pool.permission ? '' : 'out'} permission${pool.set ? '' : ', and no platform provisioner'}`;
    case 'own':
      return `an own pool with${pool.egress ? '' : 'out'} egress`;
    case 'gone':
      return pool.of === 'platform'
        ? `the platform pool disabled${pool.set ? '' : ', and no platform provisioner'}`
        : 'an own pool deleted';
  }
};

const SECRET_IN_SANDBOX: readonly Way[] = ['in the sandbox'];

// The history of a run with these secrets, no host, and a platform pool without egress that stays as it is.
const at = (
  uses: readonly Way[],
  earlier: History['earlier'],
  permission = false,
): number =>
  HISTORIES.findIndex(
    ({ started, ...history }) =>
      history.uses.join() === uses.join() &&
      history.hosts === 'no host' &&
      history.chosen === started &&
      history.asked === started &&
      history.earlier === earlier &&
      started.kind === 'platform' &&
      started.set &&
      !started.egress &&
      started.permission === permission,
  );

// A run whose secret egress injects, on a platform pool that loses its permission after the claim.
const WITHDRAWN = HISTORIES.findIndex(
  ({ uses, hosts, chosen, started, asked, earlier }) =>
    uses.join() === 'injected' &&
    hosts === 'no host' &&
    earlier === 'nothing' &&
    chosen === started &&
    started.kind === 'platform' &&
    started.egress &&
    started.permission &&
    asked.kind === 'platform' &&
    asked.set &&
    !asked.permission,
);

// The same run, on a platform pool that keeps its permission while the deployment unsets the platform provisioner after the claim.
const UNSET = HISTORIES.findIndex(
  ({ uses, hosts, chosen, started, asked, earlier }) =>
    uses.join() === 'injected' &&
    hosts === 'no host' &&
    earlier === 'nothing' &&
    chosen === started &&
    started.kind === 'platform' &&
    started.set &&
    started.egress &&
    asked.kind === 'platform' &&
    asked.permission &&
    !asked.set,
);

oracleProperty({
  id: 'pools-that-take-secrets',
  law: {
    statement:
      'A run uses secrets when egress injects them, when its workspace holds a harness key, or when its sandbox gets their real values. The platform pool starts such a run only with the permission of the operator, as the pool is when Spotlight chooses it and again when the runner starts. A pool starts a run whose secrets egress injects only while it names an egress; real values in the sandbox need none. An own push pool needs no permission. A run that no pool may start waits: for the hosts of a pull pool or a trust, for the permission when only that is missing, for the platform pool to be on when that pool is disabled and could take it, or for a pool that matches. When the chosen pool names no egress any more as the runner starts, and the run needs one, the run fails. A runner of the platform pool gets the real values only while the pool has the permission as the runner asks for them, whoever started that runner. Without it the runner gets none and ends, and the run waits for the permission, on the same attempt. While the deployment sets no platform provisioner, Spotlight keeps the platform pool with its permission, but the pool starts no run and its runners get no real values: such a run waits for a pool that matches. A runner gets them when its pool was disabled or deleted in the meantime. In the same way, the shared egress gets the secrets that it injects only while the pool has the permission, and the deployment sets the platform provisioner, as egress fetches them. Once one of them is missing, egress may not keep the ones it fetched, and when it fetches again it gets a refusal that says why and names the hosts, while the run goes on.',
    authority:
      "CONTRIBUTING.md, Platform pool: 'It takes runs that use secrets, and checks and diffs, only when the operator allows them for the workspace'. pool-fit.spec.ts: 'fits work that injects secrets only with egress, and only when the operator allows it' and 'fits work with real values in its sandbox without egress, but only when the operator allows secrets'. pool-choice.spec.ts: 'says the operator does not allow the platform pool the work when only that keeps it off' and 'says so when only that pool could take the work, also when the operator allows it no such work' and 'says no pool matches when no pool or host could take the work at all'. provision-work.service.spec.ts: 'reserves nothing for a run whose row does not say that it uses secrets, and stores it so that the row says it' and 'puts on a queued run the harness keys its workspace took since, and so hands it only to a pool that names an egress (R11-P2-129)'. runners.service.spec.ts: 'answers gone, calling nobody, for work the operator no longer allows the platform pool' and 'fails as unusable, starting no runner and calling nobody, when a run that needs egress meets a pool that names none'. reveal-sandbox-env.handler.spec.ts: 'gives no value to a runner of a pool that may not take runs with secrets, and puts the run back in the queue on the same attempt'. runner-claimants.service.spec.ts: 'lets a runner of the platform pool use secrets only while the operator allows it', 'lets no runner of the platform pool use secrets while the deployment sets no platform provisioner, also one of a pool with a run limit, and leaves the runners of the workspace as they are' and 'lets a runner of a pool or trust of the workspace use secrets, also once that is gone, and an unknown runner none'. fetch-run-secrets.handler.spec.ts: 'hands out no secret once the operator does not allow them for the runner any more, and says why, while the run keeps its hosts'. active-runs.handler.spec.ts: 'leaves out a run that may not use its secrets any more, so that egress drops them and asks again'.",
    limits:
      'One run and one push pool, with one online host or none, looked at three times an hour apart. The disabled platform pool names no egress. The pool changes at most twice: after Spotlight chooses it and before the runner starts, and after the runner claims the run and before it asks for the real values. The platform provisioner is set or not in the same way, while a real deployment restarts for that. The runner asks once, on the first attempt. Real values that a runner got stay in its sandbox until the run ends, also when the permission goes after that; a later attempt asks again. The shared egress fetches once right after the claim and once after the pool changed; the pool changes during the first of these only for a run without a host, on a pool that stayed as it was chosen. Egress is always authorized for the runner, while a real one is not authorized for the platform pool as long as no platform provisioner is set (runner-egress.service.spec.ts): which runner it may serve is not here, and neither is how often it asks whether it may keep the secrets (every 30 seconds, data-plane/egress/serve) or what it does then. A request that meets the moment in which egress drops the run can get a 403 that names the host as not bound, and egress authorizes at most 50 sandboxes a second from one address, so more withdrawn runs than that behind one address can get a 429 after a check. What becomes of a run whose harness egress refused its key is in complete-run.handler.spec.ts; when the permission comes back, egress keeps refusing until the first request after its next check (about 30 seconds later, while it reaches Spotlight), and a run that its harness ends over such a refusal, but that completes with the permission there again, counts as a rejected credential and holds the harness, for 15 minutes at first. An earlier Spotlight starts a runner here only for a run with a secret in the sandbox, and does so once. An earlier Spotlight that still answers the runner itself does not check the permission. The history does not follow a host that pulls the run, warm sandboxes, checks, diffs, labels, images or run limits. A run has no fact of its own for a Spotlight token, and the runner never gets the credential of a repository. The provision URL always accepts, and an egress that a pool names is always there. Repositories are in memory; the row of an earlier Spotlight is one that says the run uses no secrets.',
  },
  owns: [
    'src/contexts/runs/domain/services/pool-fit.ts#poolFits',
    'src/contexts/runs/domain/services/pool-fit.ts#offerCouldServe',
    'src/contexts/runs/domain/services/pool-fit.ts#allowsSecretsOf',
    'src/contexts/runs/application/services/provision-work.service.ts#ProvisionWork.due',
    'src/contexts/runners/application/services/runners.service.ts#Runners.provision',
    'src/contexts/runners/application/services/runner-pools.service.ts#RunnerPools.offersIn',
    'src/contexts/runners/application/services/runner-claimants.service.ts#RunnerClaimants.mayUseSecrets',
    'src/contexts/runs/application/commands/handlers/reveal-sandbox-env.handler.ts#RevealSandboxEnvHandler.execute',
    'src/contexts/runs/application/services/claims-taken.service.ts#ClaimsTaken.putBack',
    'src/contexts/runs/application/services/egress-secret-fetches.service.ts#EgressSecretFetches.mayInjectFor',
    'src/contexts/runs/application/services/egress-secret-fetches.service.ts#EgressSecretFetches.fetchFor',
    'src/contexts/runs/application/queries/handlers/active-runs.handler.ts#ActiveRunsHandler.execute',
    'src/contexts/runs/domain/value-objects/run-spec.vo.ts#RunSpec.usesSecrets',
    'src/contexts/runners/domain/aggregates/runner-pool.aggregate.ts#RunnerPool.takes',
    'src/contexts/runners/domain/aggregates/runner-pool.aggregate.ts#RunnerPool.servesEgressNeed',
    'src/contexts/runners/domain/aggregates/runner-pool.aggregate.ts#RunnerPool.canProvision',
  ],
  histories: HISTORIES,
  label: ({
    uses,
    hosts,
    chosen,
    started,
    asked,
    earlier,
    whileRead,
  }: History) =>
    `a run with ${uses.length === 0 ? 'no secret' : `a secret ${uses.join(' and ')}`}; an earlier Spotlight did: ${earlier}; ${hosts}; ${nameOf(chosen)}, then ${nameOf(started)}, then ${whileRead ? 'while the values are read ' : ''}${nameOf(asked)}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('outcome', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'whether the pool starts the run, what its runner gets, and why the run waits otherwise',
      seen(observations, 'outcome'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a runner that an earlier Spotlight started gets a real value without permission',
      law: 'whether the pool starts the run, what its runner gets, and why the run waits otherwise',
      history: { enumerated: at(SECRET_IN_SANDBOX, 'started a runner') },
      corrupt: saying('outcome', {
        look: 0,
        backOn: null,
        gets: { values: true, standIns: false, egress: false },
        injects: { first: 'nothing', kept: true, later: 'nothing' },
        fails: false,
        waits: null,
      }),
    },
    {
      name: 'a run that waits only for the permission waits for a pool that matches',
      law: 'whether the pool starts the run, what its runner gets, and why the run waits otherwise',
      history: { enumerated: at(SECRET_IN_SANDBOX, 'nothing') },
      corrupt: saying('outcome', {
        look: null,
        backOn: null,
        gets: null,
        injects: null,
        fails: false,
        waits: 'no-pool-matches',
      }),
    },
    {
      name: 'a pool with no egress starts a run whose secret egress injects',
      law: 'whether the pool starts the run, what its runner gets, and why the run waits otherwise',
      history: { enumerated: at(['injected'], 'nothing', true) },
      corrupt: saying('outcome', {
        look: 1,
        backOn: null,
        gets: { values: false, standIns: true, egress: false },
        injects: { first: 'values', kept: true, later: 'values' },
        fails: false,
        waits: null,
      }),
    },
    {
      name: 'egress keeps the secrets of a run after the operator took the permission away',
      law: 'whether the pool starts the run, what its runner gets, and why the run waits otherwise',
      history: { enumerated: WITHDRAWN },
      corrupt: saying('outcome', {
        look: 1,
        backOn: null,
        gets: { values: false, standIns: true, egress: true },
        injects: { first: 'values', kept: true, later: 'values' },
        fails: false,
        waits: null,
      }),
    },
    {
      name: 'egress keeps the secrets of a run while the deployment sets no platform provisioner',
      law: 'whether the pool starts the run, what its runner gets, and why the run waits otherwise',
      history: { enumerated: UNSET },
      corrupt: saying('outcome', {
        look: 1,
        backOn: null,
        gets: { values: false, standIns: true, egress: true },
        injects: { first: 'values', kept: true, later: 'values' },
        fails: false,
        waits: null,
      }),
    },
  ],
});
