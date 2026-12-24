import {
  claimableAt,
  currentWait,
  isProvisionableAt,
  WAIT_REASONS,
  WaitCauses,
  waitsForAnyRunnerAt,
  waitsItsTurn,
} from '@runs/domain/value-objects/run-waiting';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-07T12:00:00Z');
const LATER = new Date('2026-11-07T12:05:00Z');
const EARLIER = new Date('2026-11-07T11:55:00Z');

const queued = {
  state: 'queued' as const,
  claimableFrom: null,
  reservedUntil: null,
};

describe('a waiting run', () => {
  it('can be claimed once queued and past its back-off', () => {
    expect(claimableAt(queued, NOW)).toBe(true);
    expect(claimableAt({ ...queued, claimableFrom: EARLIER }, NOW)).toBe(true);
    expect(claimableAt({ ...queued, claimableFrom: LATER }, NOW)).toBe(false);
    expect(claimableAt({ ...queued, state: 'claimed' }, NOW)).toBe(false);
  });

  it('gets a new runner only while unreserved, past both back-offs, and with egress when it carries secrets', () => {
    const awaiting = {
      state: 'queued' as const,
      claimableFrom: null,
      reserved: false,
      harness: HarnessId.of('claude-code'),
      provisioning: Provisioning.rehydrate(0, null),
      injectsSecrets: false,
    };

    expect(isProvisionableAt(awaiting, NOW, false)).toBe(true);
    expect(
      isProvisionableAt({ ...awaiting, state: 'claimed' }, NOW, false),
    ).toBe(false);
    expect(isProvisionableAt({ ...awaiting, reserved: true }, NOW, false)).toBe(
      false,
    );
    expect(
      isProvisionableAt({ ...awaiting, claimableFrom: LATER }, NOW, false),
    ).toBe(false);
    expect(
      isProvisionableAt(
        { ...awaiting, provisioning: Provisioning.rehydrate(1, LATER) },
        NOW,
        false,
      ),
    ).toBe(false);
    expect(
      isProvisionableAt(
        { ...awaiting, provisioning: Provisioning.rehydrate(1, EARLIER) },
        NOW,
        false,
      ),
    ).toBe(true);
    expect(
      isProvisionableAt({ ...awaiting, injectsSecrets: true }, NOW, false),
    ).toBe(false);
    expect(
      isProvisionableAt({ ...awaiting, injectsSecrets: true }, NOW, true),
    ).toBe(true);
  });

  it('waits for any runner only while nobody holds a reservation on it', () => {
    expect(waitsForAnyRunnerAt(queued, NOW)).toBe(true);
    expect(waitsForAnyRunnerAt({ ...queued, reservedUntil: LATER }, NOW)).toBe(
      false,
    );
    expect(
      waitsForAnyRunnerAt({ ...queued, reservedUntil: EARLIER }, NOW),
    ).toBe(true);
    expect(waitsForAnyRunnerAt({ ...queued, claimableFrom: LATER }, NOW)).toBe(
      false,
    );
  });

  it('waits for the reason Spotlight noted in this queueing, while no runner is reserved for it', () => {
    const wait = {
      reason: 'no-pool-has-room' as const,
      quiet: null,
      since: NOW,
      image: null,
      queuedAt: EARLIER,
    };
    const facts = {
      state: 'queued' as const,
      queuedAt: EARLIER,
      reserved: false,
      harness: HarnessId.of('claude-code'),
      provisioning: Provisioning.none(),
    };

    expect(currentWait(facts, NOW, wait)).toEqual({
      reason: 'no-pool-has-room',
      quiet: null,
      since: NOW,
      image: null,
      until: null,
      harness: null,
    });
    expect(currentWait(facts, NOW, null)).toBeNull();
    expect(currentWait({ ...facts, queuedAt: LATER }, NOW, wait)).toBeNull();
    expect(currentWait({ ...facts, reserved: true }, NOW, wait)).toBeNull();
    expect(currentWait({ ...facts, state: 'claimed' }, NOW, wait)).toBeNull();
  });

  it('names the harness of a run that waits for a host that has it', () => {
    const codex = HarnessId.of('codex');

    expect(
      currentWait(
        {
          state: 'queued',
          queuedAt: EARLIER,
          reserved: false,
          harness: codex,
          provisioning: Provisioning.none(),
        },
        NOW,
        {
          reason: 'harness-unavailable',
          quiet: null,
          since: NOW,
          image: null,
          queuedAt: EARLIER,
        },
      ),
    ).toEqual({
      reason: 'harness-unavailable',
      quiet: null,
      image: null,
      since: NOW,
      until: null,
      harness: codex,
    });
  });

  it('says no earlier reason while a failed provision backs off, and says it again once that is over', () => {
    const wait = {
      reason: 'no-pool-has-room' as const,
      quiet: null,
      since: EARLIER,
      image: null,
      queuedAt: EARLIER,
    };
    const failed = {
      state: 'queued' as const,
      queuedAt: EARLIER,
      reserved: false,
      harness: HarnessId.of('claude-code'),
      provisioning: Provisioning.rehydrate(1, LATER),
    };

    expect(currentWait(failed, NOW, wait)).toBeNull();
    expect(currentWait(failed, LATER, wait)?.reason).toBe('no-pool-has-room');
  });

  it('waits out a hold on its harness before any other reason, and says why and which harness (R11-P3-4, R11-P3-14, R11-P3-91)', () => {
    const wait = {
      reason: 'no-pool-has-room' as const,
      quiet: null,
      since: NOW,
      image: null,
      queuedAt: EARLIER,
    };
    const facts = {
      state: 'queued' as const,
      queuedAt: EARLIER,
      reserved: true,
      harness: HarnessId.of('claude-code'),
      provisioning: Provisioning.none(),
    };
    const held = {
      harness: HarnessId.of('claude-code'),
      cause: 'usage-limit' as const,
      since: EARLIER,
      until: LATER,
    };

    expect(currentWait(facts, NOW, wait, held)).toEqual({
      reason: 'usage-limit',
      quiet: null,
      image: null,
      since: EARLIER,
      until: LATER,
      harness: HarnessId.of('claude-code'),
    });
    expect(
      currentWait(facts, NOW, wait, { ...held, cause: 'rejected-credential' }),
    ).toEqual({
      reason: 'rejected-credential',
      quiet: null,
      image: null,
      since: EARLIER,
      until: LATER,
      harness: HarnessId.of('claude-code'),
    });
    expect(
      currentWait({ ...facts, state: 'claimed' }, NOW, wait, held),
    ).toBeNull();
  });
});

describe('WaitCauses.restored', () => {
  const image = RunnerImage.of('spotlight-runner:local');

  it('keeps the image of an image-unavailable wait, and no image for another reason (R11-P2-54)', () => {
    expect(
      WaitCauses.restored({
        reason: 'image-unavailable',
        hosts: null,
        since: null,
        image,
      }),
    ).toEqual({ reason: 'image-unavailable', quiet: null, image });
    expect(
      WaitCauses.restored({
        reason: 'no-pool-has-room',
        hosts: null,
        since: null,
        image,
      }),
    ).toEqual({ reason: 'no-pool-has-room', quiet: null, image: null });
  });

  it('says only that hosts take the run when an image-unavailable wait was kept without its image', () => {
    expect(
      WaitCauses.restored({
        reason: 'image-unavailable',
        hosts: null,
        since: null,
        image: null,
      }),
    ).toEqual({ reason: 'hosts-pull', quiet: null, image: null });
  });
});

describe('a wait that ends without anyone’s help', () => {
  it('is only for a host to pull the run, or for room in a full pool', () => {
    expect(WAIT_REASONS.filter(waitsItsTurn)).toEqual([
      'hosts-pull',
      'no-pool-has-room',
    ]);
    expect(waitsItsTurn('usage-limit')).toBe(false);
    expect(waitsItsTurn('rejected-credential')).toBe(false);
  });
});
