import {
  claimableAt,
  currentWait,
  isProvisionableAt,
  waitsForAnyRunnerAt,
} from '@runs/domain/value-objects/run-waiting';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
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
      queuedAt: EARLIER,
    };
    const facts = {
      state: 'queued' as const,
      queuedAt: EARLIER,
      reserved: false,
    };

    expect(currentWait(facts, wait)).toEqual({
      reason: 'no-pool-has-room',
      quiet: null,
      since: NOW,
      until: null,
      harness: null,
    });
    expect(currentWait(facts, null)).toBeNull();
    expect(currentWait({ ...facts, queuedAt: LATER }, wait)).toBeNull();
    expect(currentWait({ ...facts, reserved: true }, wait)).toBeNull();
    expect(currentWait({ ...facts, state: 'claimed' }, wait)).toBeNull();
  });

  it('waits out a hold on its harness before any other reason, and says why and which harness (R11-P3-4, R11-P3-14, R11-P3-91)', () => {
    const wait = {
      reason: 'no-pool-has-room' as const,
      quiet: null,
      since: NOW,
      queuedAt: EARLIER,
    };
    const facts = {
      state: 'queued' as const,
      queuedAt: EARLIER,
      reserved: true,
    };
    const held = {
      harness: HarnessId.of('claude-code'),
      cause: 'usage-limit' as const,
      since: EARLIER,
      until: LATER,
    };

    expect(currentWait(facts, wait, held)).toEqual({
      reason: 'usage-limit',
      quiet: null,
      since: EARLIER,
      until: LATER,
      harness: HarnessId.of('claude-code'),
    });
    expect(
      currentWait(facts, wait, { ...held, cause: 'rejected-credential' }),
    ).toEqual({
      reason: 'rejected-credential',
      quiet: null,
      since: EARLIER,
      until: LATER,
      harness: HarnessId.of('claude-code'),
    });
    expect(currentWait({ ...facts, state: 'claimed' }, wait, held)).toBeNull();
  });
});
