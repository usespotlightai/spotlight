import type { Run } from '@runs/domain/aggregates/run.aggregate';
import type {
  Claimant,
  SandboxRouting,
} from '@runs/domain/value-objects/claimant';
import type { RunPriority } from '@runs/domain/value-objects/run-priority.vo';
import type { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import type { RunState } from '@runs/domain/value-objects/run-state';
import type { RunTags } from '@runs/domain/value-objects/run-tags.vo';
import { isProvisionableAt } from '@runs/domain/value-objects/run-waiting';
import type { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ClaimCursor {
  readonly priority: number;
  readonly createdAt: Date;
  readonly id: string;
}

export interface QueuedRuns<Waiting = Run> {
  readonly waiting: readonly Waiting[];
  readonly leasedRequesters: readonly RunRequester[];
}

// What the provision tick reads of a queued run. It reads the whole run again only when it reserves a runner for it.
export interface AwaitingRun {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly priority: RunPriority;
  readonly createdAt: Date;
  readonly queuedAt: Date;
  readonly state: RunState;
  readonly claimableFrom: Date | null;
  readonly reserved: boolean;
  readonly provisioning: Provisioning;
  readonly tags: RunTags;
  readonly placement: RunnerPlacement;
  readonly harness: HarnessId;
  readonly usesSecrets: boolean;
  readonly injectsSecrets: boolean;
  readonly exclusive: boolean;
  readonly requester: RunRequester;
}

export type AwaitingRuns = QueuedRuns<AwaitingRun>;

export interface ReadyWarm {
  readonly line: LineId;
  readonly fingerprint: WarmFingerprint;
}

const sameWarm = (a: ReadyWarm, b: ReadyWarm): boolean =>
  a.line.equals(b.line) && a.fingerprint.equals(b.fingerprint);

const fits = (run: Run, by: Pick<Claimant, 'harnesses' | 'offer'>): boolean =>
  by.harnesses.some((each) => each.equals(run.harness)) &&
  run.placement.matches(by.offer);

const WARM_WAIT_MS = 60_000;

const hasKey = (
  key: WorkingCopyKey,
  keys: readonly WorkingCopyKey[],
): boolean => keys.some((each) => each.equals(key));

const startsFresh = (
  run: Run,
  warm: ReadyWarm,
  archived: readonly WorkingCopyKey[],
): boolean => {
  const key = run.workingCopyKey;

  return (
    (run.line?.equals(warm.line) ?? false) &&
    (run.lineFingerprint?.equals(warm.fingerprint) ?? false) &&
    key !== null &&
    run.restore === null &&
    !hasKey(key, archived)
  );
};

const routed = (
  run: Run,
  routing: SandboxRouting | undefined,
  archived: readonly WorkingCopyKey[],
): boolean => {
  const key = run.workingCopyKey?.value ?? '';

  if (!routing) {
    return true;
  }

  if ('into' in routing) {
    return key === routing.into.value;
  }

  const avoided = routing.avoiding.some((each) => each.value === key);

  return 'firstOfLine' in routing
    ? !avoided &&
        startsFresh(
          run,
          { line: routing.firstOfLine, fingerprint: routing.fingerprint },
          archived,
        )
    : !avoided;
};

const takeable = (
  run: Run,
  by: Claimant,
  now: Date,
  archived: readonly WorkingCopyKey[],
): boolean =>
  run.state === 'queued' &&
  run.claimableAt(now) &&
  run.workspaceId.equals(by.workspaceId) &&
  (by.claims === 'reserved'
    ? run.isReservedAt(now) && (run.reservation?.isFor(by.runner) ?? false)
    : !run.isReservedAt(now) || (run.reservation?.isFor(by.runner) ?? false)) &&
  fits(run, by) &&
  routed(run, by.sandbox, archived);

const waitsForItsRequester = (
  run: Pick<AwaitingRun, 'exclusive' | 'requester'>,
  leased: readonly RunRequester[],
): boolean =>
  run.exclusive &&
  leased.some((each) => each.subject === run.requester.subject);

type RequestedSandboxClaim = 'skip' | 'run-of-its-key' | 'start';

const forRequested = (
  newest: Run | null,
  by: Pick<Claimant, 'harnesses' | 'offer'>,
): RequestedSandboxClaim =>
  newest && !fits(newest, by)
    ? 'skip'
    : newest?.state === 'queued'
      ? 'run-of-its-key'
      : 'start';

const sooner = (a: Run, b: Run): number =>
  b.priority.value - a.priority.value ||
  a.createdAt.getTime() - b.createdAt.getTime() ||
  (a.id.value < b.id.value ? -1 : a.id.value > b.id.value ? 1 : 0);

export const ClaimOrder = {
  fits,

  needsArchivedKeys(by: Claimant): boolean {
    return by.sandbox !== undefined && 'firstOfLine' in by.sandbox;
  },

  cursorAfter(
    page: readonly Pick<AwaitingRun, 'priority' | 'createdAt' | 'id'>[],
  ): ClaimCursor | null {
    const last = itemAt(page, page.length - 1);

    return last
      ? {
          priority: last.priority.value,
          createdAt: last.createdAt,
          id: last.id.value,
        }
      : null;
  },

  forRequested,

  leavesImage(queued: readonly Run[], image: RunnerImage): boolean {
    return queued.some((each) => !each.placement.names(image));
  },

  warmWaitSince(now: Date): Date {
    return new Date(now.getTime() - WARM_WAIT_MS);
  },

  reservedForWarm(input: {
    ready: readonly ReadyWarm[];
    firstRuns: QueuedRuns;
    archived: readonly WorkingCopyKey[];
    avoiding: readonly WorkingCopyKey[];
    now: Date;
  }): WorkingCopyKey[] {
    const since = ClaimOrder.warmWaitSince(input.now);
    const reserved: WorkingCopyKey[] = [];
    const kinds = input.ready.filter(
      (each, at) =>
        input.ready.findIndex((other) => sameWarm(each, other)) === at,
    );

    for (const warm of kinds) {
      const count = input.ready.filter((each) => sameWarm(each, warm)).length;
      reserved.push(
        ...input.firstRuns.waiting
          .filter(
            (run) =>
              run.state === 'queued' &&
              run.queuedAt >= since &&
              startsFresh(run, warm, input.archived),
          )
          .sort(sooner)
          .flatMap((run) => (run.workingCopyKey ? [run.workingCopyKey] : []))
          .filter(
            (key) => !hasKey(key, input.avoiding) && !hasKey(key, reserved),
          )
          .slice(0, count),
      );
    }

    return reserved;
  },

  // Also the runs that carry secrets: whether an egress serves them is for each pool and host to say.
  provisionable(queued: AwaitingRuns, now: Date): AwaitingRun[] {
    return queued.waiting.filter(
      (each) =>
        isProvisionableAt(each, now, true) &&
        !waitsForItsRequester(each, queued.leasedRequesters),
    );
  },

  inOrder(
    candidates: QueuedRuns,
    by: Claimant,
    now: Date,
    archived: readonly WorkingCopyKey[],
  ): Run[] {
    return candidates.waiting
      .filter(
        (each) =>
          takeable(each, by, now, archived) &&
          !waitsForItsRequester(
            { exclusive: each.policy.exclusive, requester: each.requester },
            candidates.leasedRequesters,
          ),
      )
      .sort(sooner);
  },
};
