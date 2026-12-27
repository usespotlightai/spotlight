// Runs, checks and sandboxes that wait in two workspaces, and hosts that ask for work.
import type { HostCredentials } from '@runners/application/ports/runner-authenticator.port';
import type {
  LeasedWork,
  RunnersPort,
} from '@runners/application/ports/runners.port';
import type {
  SandboxesPort,
  SandboxForRun,
  StartedSandbox,
} from '@runners/application/ports/sandboxes.port';
import { ClaimHostWorkHandler } from '@runs/application/commands/handlers/claim-host-work.handler';
import { ClaimHostWorkCommand } from '@runs/application/commands/runner.commands';
import type { HostClaimDto } from '@runs/application/dto/host.dto';
import type { ExclusiveClaimLocksPort } from '@runs/application/ports/exclusive-claim-locks.port';
import type {
  ClaimedCheck,
  ReviewWorkPort,
} from '@runs/application/ports/review-work.port';
import type { RunJournalPort } from '@runs/application/ports/run-journal.port';
import type { StartDecision } from '@runs/application/ports/run-start-gates.port';
import { ClaimGate } from '@runs/application/services/claim-gate.service';
import { ClaimsTaken } from '@runs/application/services/claims-taken.service';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { LongPoll } from '@runs/application/services/long-poll';
import { RunClaims } from '@runs/application/services/run-claims.service';
import { RunnerUpdateMarks } from '@runs/application/services/runner-update-marks.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  orderedFor,
  workingCopyKeyOf,
} from '@runs/domain/aggregates/run.fake-spec';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { WorkingCopyArchiveRepository } from '@runs/domain/repositories/working-copy-archive.repository';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { RunGrantsPort } from '@secrets/application/ports/run-grants.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { ReviewWorkId } from '@shared-kernel/domain/value-objects/review-work-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { RunningImage } from '@shared-kernel/domain/value-objects/running-image.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

import { storedAndRead } from './run-lives';

const START = Date.parse('2026-12-01T09:00:00.000Z');
const IMAGE = 'ghcr.io/acme/runner:main';
const GONE = 'ghcr.io/acme/runner:gone';
const OLDER = 'sha256:older';

// Ada's hosts have a GPU, Bob's have none, and Dan's are in another workspace.
export const HOSTS = {
  Ada: { workspace: 'ws_1', labels: ['gpu'] },
  Bob: { workspace: 'ws_1', labels: [] },
  Dan: { workspace: 'ws_2', labels: ['gpu'] },
} as const;

export type Host = keyof typeof HOSTS;

export interface RunToDo {
  // Its task has the same name.
  readonly name: string;
  readonly workspace?: 'ws_2';
  readonly gpu?: boolean;
  // It names the image that the hosts have no more.
  readonly gone?: boolean;
  readonly line?: string;
  // An earlier run of its task stored files.
  readonly archived?: boolean;
}

export interface Box {
  readonly id: string;
  readonly task: string | null;
  readonly line: string | null;
  // The sandbox was made for the setup that the runs of its line have no more.
  readonly outdated?: boolean;
  readonly state: 'requested' | 'idle' | 'started' | 'busy' | 'closing';
  readonly on: Host | null;
  readonly run: string | null;
}

export interface World {
  // Oldest first.
  readonly runs: readonly RunToDo[];
  readonly boxes: readonly Box[];
  // It needs a GPU.
  readonly check: boolean;
}

// What goes wrong the first time that it can.
export const FAULTS = [
  'nothing',
  'the hooks refuse the run',
  'the hooks do not answer',
  'the runner is spent',
  'the sandbox is lost',
  'the sandboxes fail',
  'another host asks at once',
] as const;

export type Fault = (typeof FAULTS)[number];

const keyOf = (task: string): string => `requester/subject-${task}`;

const queuedRun = (run: RunToDo, place: number): Run =>
  Run.enqueue({
    id: RunId.of(run.name),
    workspaceId: WorkspaceId.of(run.workspace ?? 'ws_1'),
    harness: HarnessId.of('claude-code'),
    placement: RunnerPlacement.of(run.gpu === true ? ['gpu'] : []).in(
      run.gone === true ? RunnerImage.of(GONE) : null,
    ),
    line: run.line === undefined ? null : LineId.of(run.line),
    ...orderedFor.holdingTurn(run.name, 0),
    now: new Date(START + place),
    spec: RunSpec.of({
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: `work on ${run.name}`,
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
    }),
  });

export interface Asking {
  readonly host: Host;
  readonly into?: string;
  // The image that the sandbox was made from, where the host runs another one now or none of that name.
  readonly image?: 'older' | 'gone';
}

export interface WorkWaiting {
  readonly asks: (asking: Asking, meanwhile: Meanwhile) => Promise<string>;
  readonly pass: (seconds: number) => void;
  readonly idle: () => readonly string[];
  readonly runs: () => Readonly<Record<string, string>>;
  readonly boxes: () => Readonly<Record<string, string>>;
  readonly rival: () => string;
  readonly check: () => string;
  readonly handedBack: readonly string[];
  // The runs that were told that their sandbox goes, as its image is no longer theirs.
  readonly moved: readonly string[];
  // The hosts where an idle sandbox was to make room for a run that waits.
  readonly drainedFor: readonly string[];
}

export interface Meanwhile {
  readonly fault: Fault;
  // Who asks at the same moment, where that is what goes wrong.
  readonly rival: Asking;
}

export const workWaiting = (world: World): WorkWaiting => {
  let now = START + 1_000;
  let fault: Meanwhile = { fault: 'nothing', rival: { host: 'Ada' } };
  const clock = {
    now: () => new Date(now),
    sleep: async (ms: number) => {
      now += ms;
    },
  };
  // True once: the first time that this can go wrong.
  const goesWrong = (...kinds: readonly Fault[]): boolean => {
    const isNow = kinds.includes(fault.fault);

    if (isNow) {
      fault = { ...fault, fault: 'nothing' };
    }

    return isNow;
  };

  const stored = new Map<string, Run>();
  const archived: WorkingCopyKey[] = [];
  const handedBack: string[] = [];
  const says: { rival: string } = { rival: 'none' };

  world.runs.forEach((each, place) => {
    const run = queuedRun(each, place);

    stored.set(each.name, run);

    if (each.archived === true) {
      archived.push(workingCopyKeyOf(run));
    }
  });

  const all = (): readonly Run[] =>
    [...stored.values()].map((each) => storedAndRead(each));
  const leasedRequesters = () =>
    all().flatMap((each) => (each.state === 'claimed' ? [each.requester] : []));
  const queuedIn = (workspaceId: WorkspaceId): readonly Run[] =>
    all().filter(
      (each) => each.state === 'queued' && each.workspaceId.equals(workspaceId),
    );
  const runs = partial<RunRepository>({
    // More than may be claimed: the rules of the order leave out the rest.
    claimCandidates: async (_by, _now, { after }) => ({
      waiting:
        after === null ? all().filter((each) => each.state === 'queued') : [],
      leasedRequesters: leasedRequesters(),
    }),
    leasedAmong: async (requesters) =>
      leasedRequesters().filter((each) =>
        requesters.some((other) => other.subject === each.subject),
      ),
    findById: async ({ value }) => {
      const run = stored.get(value);

      return run ? storedAndRead(run) : null;
    },
    newestWithKey: async (workspaceId, key) =>
      all().find(
        (each) =>
          each.workspaceId.equals(workspaceId) &&
          workingCopyKeyOf(each).equals(key),
      ) ?? null,
    queuedWithKey: async (workspaceId, key) =>
      queuedIn(workspaceId).filter((each) =>
        workingCopyKeyOf(each).equals(key),
      ),
    queuedFirstRuns: async (workspaceId, { lines, avoiding, queuedSince }) => ({
      waiting: queuedIn(workspaceId).filter(
        (each) =>
          lines.some((line) => each.line?.equals(line) === true) &&
          each.queuedAt >= queuedSince &&
          !avoiding.some((key) => workingCopyKeyOf(each).equals(key)),
      ),
      leasedRequesters: leasedRequesters(),
    }),
    save: async (run) => {
      if (goesWrong('another host asks at once')) {
        says.rival = await asks(fault.rival);
      }

      const found = stored.get(run.id.value);

      if (found?.version !== run.version) {
        throw new RunVersionConflictError(run.id.value);
      }
      stored.set(run.id.value, storedAndRead(run, run.version + 1));
    },
  });

  const boxes = new Map(world.boxes.map((each) => [each.id, each]));
  const change = (box: Box, part: Partial<Box>): void => {
    boxes.set(box.id, { ...box, ...part });
  };
  // All sandboxes are of the first workspace; those of the hosts of another one would be a fault.
  const boxesIn = (workspace: string): readonly Box[] =>
    workspace === 'ws_1' ? [...boxes.values()] : [];
  const boxOf = (id: string): Box => {
    const box = boxes.get(id);

    if (!box) {
      throw new Error(`no sandbox ${id}`);
    }

    return box;
  };
  const started = (id: string): StartedSandbox => ({
    id,
    token: `token of ${id}`,
    workingCopies: null,
  });
  const assertAsStored = ({
    runId,
    attempt,
    key,
    workspaceId,
  }: SandboxForRun) => {
    const run = stored.get(runId);

    if (
      run?.attempt.number !== attempt ||
      run.workingCopyKey?.value !== key ||
      run.workspaceId.value !== workspaceId
    ) {
      throw new Error(`a sandbox for something else than ${runId}`);
    }
  };
  const hold = (box: Box, run: SandboxForRun): boolean => {
    assertAsStored(run);

    if (goesWrong('the sandboxes fail')) {
      throw new Error('the database is gone');
    }
    if (
      goesWrong('the sandbox is lost') ||
      box.state !== 'idle' ||
      box.on !== run.hostId
    ) {
      return false;
    }
    change(box, { state: 'busy', run: run.runId, task: run.runId });

    return true;
  };
  // Warm sandboxes are set up as the runs of the line that any host can do.
  const fingerprintOf = ({ outdated }: Box): string =>
    outdated === true
      ? 'an earlier setup'
      : WarmFingerprint.ofSetup({
          checkouts: [],
          placement: RunnerPlacement.anywhere(),
        }).value;
  const taking = (box: Box) => ({
    id: box.id,
    workspaceId: 'ws_1',
    ...(box.line === null
      ? { key: keyOf(box.task ?? 'nobody') }
      : { warmFor: box.line, fingerprint: fingerprintOf(box) }),
  });
  const sandboxes = partial<SandboxesPort>({
    holdForRun: async (run) => {
      assertAsStored(run);

      if (goesWrong('the sandboxes fail')) {
        throw new Error('the database is gone');
      }
      if (goesWrong('the sandbox is lost')) {
        return null;
      }
      const open = boxesIn(run.workspaceId).find(
        (each) =>
          each.task !== null &&
          keyOf(each.task) === run.key &&
          each.state !== 'closing',
      );

      if (open && open.state !== 'requested') {
        throw new Error(`${run.runId} has an open sandbox elsewhere`);
      }
      const box: Box = open ?? {
        id: `sandbox of ${run.runId}`,
        task: run.runId,
        line: null,
        state: 'busy',
        on: null,
        run: null,
      };

      change(box, { state: 'busy', on: hostOf(run.hostId), run: run.runId });

      return started(box.id);
    },
    takingRuns: async (id, host) => {
      const box = boxes.get(id);

      return box?.state === 'idle' && box.on === host ? taking(box) : null;
    },
    holdInSandbox: async (id, run) =>
      boxOf(id).line === null && hold(boxOf(id), run),
    adoptForRun: async (id, run) =>
      boxOf(id).line !== null && hold(boxOf(id), run),
    imageUpdatedSince: async (_host, image, madeFrom) =>
      image === IMAGE && madeFrom === OLDER,
    lostItsImage: async (id, host, image) =>
      image === GONE && boxOf(id).on === host,
    liveKeysIn: async (workspace) =>
      boxesIn(workspace).flatMap((each) =>
        each.task !== null && each.state !== 'requested'
          ? [keyOf(each.task)]
          : [],
      ),
    requestedIn: async (workspace) =>
      boxesIn(workspace).flatMap((each) =>
        each.task !== null && each.state === 'requested'
          ? [{ id: each.id, key: keyOf(each.task) }]
          : [],
      ),
    startRequested: async (id, host) => {
      const box = boxOf(id);

      if (box.state !== 'requested') {
        return null;
      }
      change(box, { state: 'started', on: hostOf(host) });

      return started(id);
    },
    drain: async (id) => {
      change(boxOf(id), { state: 'closing' });
    },
    requestedWarmIn: async (workspace) =>
      boxesIn(workspace).flatMap((each) =>
        each.line !== null && each.state === 'requested' ? [each.id] : [],
      ),
    // A warm sandbox runs where the runs of its line could: this one needs a GPU.
    startWarm: async (id, host, offer) => {
      const box = boxOf(id);

      if (box.state !== 'requested' || !offer.values.includes('gpu')) {
        return null;
      }
      change(box, { state: 'started', on: hostOf(host) });

      return {
        ...started(id),
        warm: { line: box.line ?? '', checkouts: [], base: null },
      };
    },
    readyWarmIn: async (workspace) =>
      boxesIn(workspace).flatMap((each) =>
        each.line !== null && each.state === 'idle'
          ? [
              {
                id: each.id,
                line: each.line,
                fingerprint: fingerprintOf(each),
              },
            ]
          : [],
      ),
  });

  let check: 'none' | 'waits' | Host = world.check ? 'waits' : 'none';
  let checkedBy: RunnerId | null = null;
  const theCheck: ClaimedCheck = {
    kind: 'check',
    checkId: ReviewWorkId.of('stack_1'),
    recheck: false,
    repository: 'widgets',
    base: null,
    setup: null,
    command: 'npm test',
    change: { files: [], steps: [] },
  };
  const reviewWork = partial<ReviewWorkPort>({
    claimNext: async (workspaceId, runner, offer) => {
      if (
        check !== 'waits' ||
        workspaceId.value !== 'ws_1' ||
        !offer.values.includes('gpu')
      ) {
        return null;
      }
      check = hostOfRunner(runner);
      checkedBy = runner;

      return theCheck;
    },
    unclaim: async (work, runner) => {
      if (work.id.equals(theCheck.checkId) && checkedBy?.equals(runner)) {
        check = 'waits';
        checkedBy = null;
      }
    },
  });

  interface Runner {
    readonly id: RunnerId;
    readonly host: Host;
    readonly into: string | null;
    work: LeasedWork | null;
    isReleased: boolean;
  }

  const runnersStarted: Runner[] = [];
  const hostOf = (name: string): Host => {
    if (name !== 'Ada' && name !== 'Bob' && name !== 'Dan') {
      throw new Error(`no host ${name}`);
    }

    return name;
  };
  const runnerOf = (id: RunnerId): Runner => {
    const runner = runnersStarted.find((each) => each.id.equals(id));

    if (!runner || runner.isReleased) {
      throw new Error(`no runner ${id.value}`);
    }

    return runner;
  };
  const hostOfRunner = (id: RunnerId): Host => runnerOf(id).host;
  const runners = partial<RunnersPort>({
    start: async (source, host, image, _at, _until, into) => {
      if (source.kind !== 'pool' || source.id !== `pool of ${host}`) {
        return { outcome: 'gone' };
      }
      if (image !== IMAGE) {
        return { outcome: 'image-unreported' };
      }
      const id = RunnerId.of(`runner_${runnersStarted.length + 1}`);

      runnersStarted.push({
        id,
        host: hostOf(host),
        into: into ?? null,
        work: null,
        isReleased: false,
      });

      return {
        outcome: 'started',
        runnerId: id,
        token: `token of ${id.value}`,
        egressToken: `egress token of ${id.value}`,
      };
    },
    claim: async (id, work) => {
      if (goesWrong('the runner is spent')) {
        throw new Error('the runner is spent');
      }
      runnerOf(id).work = work;
    },
    release: async (id) => {
      runnerOf(id).isReleased = true;
    },
  });

  const logger: LoggerPort = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
  const transaction = { inTransaction: <T>(work: () => Promise<T>) => work() };
  const archives = partial<WorkingCopyArchiveRepository>({
    completedKeysAmong: async (workspaceId, keys) =>
      workspaceId.value === 'ws_1'
        ? keys.filter((key) => archived.some((each) => each.equals(key)))
        : [],
  });
  const claims = new RunClaims(
    runs,
    telemetryInMemory(),
    { linkActiveSpanTo: async () => {} },
    partial<ExclusiveClaimLocksPort>({
      claimingFor: async (_requester, claim) => claim(),
    }),
    archives,
    { note: async () => {}, clear: async () => {} },
    partial<HarnessHolds>({
      letsThrough: async () => true,
      unprobedBy: async () => {},
    }),
    logger,
    partial<HeldHarnessKeys>({ of: async () => [] }),
  );
  const gate = new ClaimGate(runs, clock, logger);

  gate.register({
    owner: 'requester',
    mayStart: async (): Promise<StartDecision> =>
      goesWrong('the hooks refuse the run')
        ? { kind: 'denied', reason: 'not on a Sunday' }
        : goesWrong('the hooks do not answer')
          ? { kind: 'retry', because: 'no answer' }
          : { kind: 'allowed', sections: [], skipped: null },
  });

  const moved: string[] = [];
  const drainedFor: string[] = [];
  const handler = new ClaimHostWorkHandler(
    {
      authenticate: async ({ bearer }: HostCredentials) => {
        const host = hostOf(bearer ?? '');

        return {
          source: { kind: 'pool', id: `pool of ${host}` },
          workspaceId: WorkspaceId.of(HOSTS[host].workspace),
          offer: RunnerOffer.of(HOSTS[host].labels),
          workingCopies: null,
        };
      },
    },
    runners,
    {
      mayUseSecrets: async () => true,
      claimantOf: async () => null,
      registeredClaimantOf: async (id) => {
        const { host } = runnerOf(id);

        return {
          workspaceId: WorkspaceId.of(HOSTS[host].workspace),
          harnesses: [HarnessId.of('claude-code')],
          offer: RunnerOffer.of(HOSTS[host].labels).runningIn(
            RunningImage.of(RunnerImage.of(IMAGE), true),
          ),
          claims: 'any',
          source: { kind: 'pool', key: `pool of ${host}`, platform: false },
        };
      },
    },
    runs,
    claims,
    reviewWork,
    clock,
    gate,
    new ClaimsTaken(
      runs,
      reviewWork,
      runners,
      clock,
      logger,
      partial<RunGrantsPort>({
        handedBack: async ({ workspaceId, runId, attempt }) => {
          handedBack.push(`${runId} of ${workspaceId}, attempt ${attempt}`);
        },
      }),
      transaction,
    ),
    // Nobody signals, so a host asks once and then hears that there is nothing.
    new LongPoll(clock, telemetryInMemory(), {
      watch: () => () => {},
      signal: () => {},
    }),
    sandboxes,
    { hosts: () => [] },
    archives,
    {
      startWarmIfRoomOn: async (_host, _at, start) => start(),
      drainIdleOn: async (host, _at, isWaiting) => {
        if (await isWaiting()) {
          drainedFor.push(host);
        }
      },
    },
    new RunnerUpdateMarks(
      partial<RunJournalPort>({
        appendControlPlaneEntry: async (attempt, { type, at }) => {
          moved.push(attempt.runId.value);

          return { seq: -1, type, at, inserted: true };
        },
      }),
    ),
  );

  const worded = (host: Host, answer: HostClaimDto): string => {
    if (answer.outcome === 'sandbox') {
      return `starts ${answer.sandboxId}`;
    }
    if (answer.outcome !== 'claimed') {
      return answer.outcome;
    }
    const { work, runnerId, sandboxId } = answer;
    const id = work.kind === 'run' ? work.run.id : 'the check';
    const runner = runnerOf(RunnerId.of(runnerId));
    const isLeased =
      runner.host === host &&
      runner.work?.kind === work.kind &&
      (work.kind === 'check'
        ? check === host && runner.work.id === 'stack_1'
        : runner.work.id === id &&
          stored.get(id)?.isLeasedBy(runner.id) === true);

    return `${isLeased ? 'works on' : 'thinks it works on'} ${id}${sandboxId === null ? '' : ` in ${sandboxId}${answer.reused ? ', again' : ''}`}`;
  };
  const asks = async ({ host, into, image }: Asking): Promise<string> => {
    try {
      return worded(
        host,
        await handler.execute(
          new ClaimHostWorkCommand(
            { bearer: host, trust: undefined },
            host,
            image === 'gone' ? GONE : IMAGE,
            into ?? null,
            into === undefined
              ? null
              : image === 'older'
                ? OLDER
                : 'this image',
          ),
        ),
      );
    } catch {
      return 'an error';
    }
  };

  return {
    asks: async (asking, meanwhile) => {
      fault = meanwhile;

      const said = await asks(asking);

      fault = { ...fault, fault: 'nothing' };

      return said;
    },
    pass: (seconds) => {
      now += seconds * 1_000;
    },
    // Runners that were not let go and work on nothing.
    idle: () =>
      runnersStarted.flatMap(({ id, host, work, isReleased }) =>
        isReleased ||
        (work?.kind === 'run'
          ? stored.get(work.id)?.isLeasedBy(id) === true
          : work !== null && check === host)
          ? []
          : [id.value],
      ),
    runs: () =>
      Object.fromEntries(
        [...stored].map(([name, run]) => [
          name,
          run.state === 'claimed'
            ? `with ${runnersStarted.find((each) => run.isLeasedBy(each.id))?.host}`
            : run.state,
        ]),
      ),
    boxes: () =>
      Object.fromEntries(
        [...boxes.values()].map(({ id, state, on, run }) => [
          id,
          [state, on, run].filter((each) => each !== null).join(' '),
        ]),
      ),
    rival: () => says.rival,
    check: () => check,
    handedBack,
    moved,
    drainedFor,
  };
};
