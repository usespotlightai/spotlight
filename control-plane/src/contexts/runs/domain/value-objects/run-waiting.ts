import type { HoldCause } from '@runs/domain/value-objects/hold-cause';
import type { RunState } from '@runs/domain/value-objects/run-state';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';

interface WaitingFacts {
  readonly state: RunState;
  readonly claimableFrom: Date | null;
  readonly reservedUntil: Date | null;
}

export const claimableAt = (
  run: Pick<WaitingFacts, 'state' | 'claimableFrom'>,
  now: Date,
): boolean =>
  run.state === 'queued' &&
  (run.claimableFrom === null || run.claimableFrom <= now);

export const waitsForAnyRunnerAt = (run: WaitingFacts, now: Date): boolean =>
  claimableAt(run, now) &&
  (run.reservedUntil === null || run.reservedUntil <= now);

interface ProvisionFacts {
  readonly state: RunState;
  readonly claimableFrom: Date | null;
  readonly reserved: boolean;
  readonly provisioning: Provisioning;
  readonly injectsSecrets: boolean;
}

// Spotlight may reserve a new runner for a queued run once nothing holds it, its provisioning backoff is over, and a runner may claim it. A run that carries secrets needs a sandbox with egress.
export const isProvisionableAt = (
  run: ProvisionFacts,
  now: Date,
  withEgress: boolean,
): boolean =>
  claimableAt(run, now) &&
  !run.reserved &&
  (withEgress || !run.injectsSecrets) &&
  run.provisioning.isDue(now);

// Why Spotlight provisions no runner for a queued run: the hosts of a pull pool or a trust take it, only such hosts take it and none of them reports in, only such hosts take it and none of those online can start its image, it names no image and none of those online has a default image ready, only such hosts take it and none of those online that can start its image has its harness in it, the pools that fit it are full or not ready for its image, only the platform pool could take it and the operator does not allow it that work or disabled the pool, a pool or host fits it but keeps its working copies elsewhere, or no pool fits it.
export const WAIT_REASONS = [
  'hosts-pull',
  'hosts-offline',
  'image-unavailable',
  'no-default-image',
  'harness-unavailable',
  'no-pool-has-room',
  'platform-pool-not-allowed',
  'platform-pool-disabled',
  'no-pool-keeps-its-working-copies',
  'no-pool-matches',
] as const;

export type WaitReason = (typeof WAIT_REASONS)[number];

// The waits in which a run only waits its turn: for a host to pull it, or for room in a pool that is full or not ready for its image. Any other reason, a new one too, keeps the run from starting, and so does a hold on its harness, also one that ends at a set time.
const TURN_REASONS = [
  'hosts-pull',
  'no-pool-has-room',
] as const satisfies readonly WaitReason[];

type TurnReason = (typeof TURN_REASONS)[number];

export const waitsItsTurn = (
  reason: WaitReason | HoldCause,
): reason is TurnReason => (TURN_REASONS as readonly string[]).includes(reason);

// The hosts that a run waits for while none of them reports in.
export interface QuietHosts {
  readonly hosts: readonly string[];
  // When Spotlight last heard from one of them, or null when none is left to hear from.
  readonly since: Date | null;
}

// Why a queued run waits. Quiet names the hosts for hosts-offline, and only for it. Image names the image for image-unavailable, and only for it.
export interface WaitCause {
  readonly reason: WaitReason;
  readonly quiet: QuietHosts | null;
  readonly image: RunnerImage | null;
}

export const WaitCauses = {
  // The run waits for hosts that are all offline.
  hostsOffline(quiet: QuietHosts): WaitCause {
    return { reason: 'hosts-offline', quiet, image: null };
  },

  // The run waits for hosts, and none of those online can start its image (R11-P2-54).
  imageUnavailable(image: RunnerImage): WaitCause {
    return { reason: 'image-unavailable', quiet: null, image };
  },

  // The run waits for another reason, which names no hosts and no image.
  of(
    reason: Exclude<WaitReason, 'hosts-offline' | 'image-unavailable'>,
  ): WaitCause {
    return { reason, quiet: null, image: null };
  },

  // A cause as Spotlight kept it. A hosts-offline wait kept without its hosts names none. An image-unavailable wait kept without its image says only that hosts take it.
  restored(input: {
    readonly reason: WaitReason;
    readonly hosts: readonly string[] | null;
    readonly since: Date | null;
    readonly image: RunnerImage | null;
  }): WaitCause {
    if (input.reason === 'hosts-offline') {
      return WaitCauses.hostsOffline({
        hosts: input.hosts ?? [],
        since: input.since,
      });
    }

    if (input.reason === 'image-unavailable') {
      return input.image
        ? WaitCauses.imageUnavailable(input.image)
        : WaitCauses.of('hosts-pull');
    }

    return WaitCauses.of(input.reason);
  },
};

// Why a queued run waits, and since when, with its harness when no online host has it in the run's image; or that its harness is held, at a usage limit or for a rejected credential, until a time, so that a person can retry that harness (R11-P3-4, R11-P3-14, R11-P3-91).
export type RunWait =
  | (WaitCause & {
      readonly since: Date;
      readonly until: null;
      readonly harness: HarnessId | null;
    })
  | {
      readonly reason: HoldCause;
      readonly quiet: null;
      readonly image: null;
      readonly since: Date;
      readonly until: Date;
      readonly harness: HarnessId;
    };

// A wait as Spotlight keeps it: it belongs to one queueing of the run.
export interface QueuedRunWait extends WaitCause {
  readonly since: Date;
  readonly queuedAt: Date;
}

// A hold on the run's harness, which harness, why, from when it began until runs may start again.
export interface HarnessHoldWait {
  readonly harness: HarnessId;
  readonly cause: HoldCause;
  readonly since: Date;
  readonly until: Date;
}

interface WaitFacts {
  readonly state: RunState;
  readonly queuedAt: Date;
  readonly reserved: boolean;
  readonly harness: HarnessId;
  readonly provisioning: Provisioning;
}

// A queued run waits out a hold on its harness before anything else. Otherwise a wait holds while the run is queued and no runner is reserved for it. A wait from an earlier queueing of the run no longer holds. Neither does one while a failed provision backs off: Spotlight reserved a runner for it since, and Spotlight notes no wait until it tries again.
export const currentWait = (
  run: WaitFacts,
  now: Date,
  wait: QueuedRunWait | null,
  held: HarnessHoldWait | null = null,
): RunWait | null => {
  if (run.state !== 'queued') {
    return null;
  }

  if (held) {
    return {
      reason: held.cause,
      quiet: null,
      image: null,
      since: held.since,
      until: held.until,
      harness: held.harness,
    };
  }

  return wait &&
    !run.reserved &&
    run.provisioning.isDue(now) &&
    wait.queuedAt.getTime() === run.queuedAt.getTime()
    ? {
        reason: wait.reason,
        quiet: wait.quiet,
        image: wait.image,
        since: wait.since,
        until: null,
        harness: wait.reason === 'harness-unavailable' ? run.harness : null,
      }
    : null;
};
