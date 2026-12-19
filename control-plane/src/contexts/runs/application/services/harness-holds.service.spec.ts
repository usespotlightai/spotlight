import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { HarnessHolds } from '@runs/application/services/harness-holds.service';
import { HarnessHold } from '@runs/domain/aggregates/harness-hold.aggregate';
import type { HarnessHoldRepository } from '@runs/domain/repositories/harness-hold.repository';
import type { HoldCause } from '@runs/domain/value-objects/hold-cause';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-19T09:00:00.000Z');
const RESET = new Date('2026-12-19T13:00:00.000Z');
const NEXT_RESET = new Date('2026-12-19T14:00:00.000Z');
const MINUTE = 60_000;
const later = (ms: number) => new Date(NOW.getTime() + ms);

const WORKSPACE = WorkspaceId.of('ws_1');
const HARNESS = HarnessId.of('claude-code');
const PROBE = RunId.of('run_probe');
const OTHER = RunId.of('run_other');

const runOf = (id: RunId) => ({
  id,
  workspaceId: WORKSPACE,
  harness: HARNESS,
});

let stored: HarnessHold | null;

const holds: HarnessHoldRepository = {
  find: async () => stored,
  in: async () => (stored ? [stored] : []),
  save: async (hold) => {
    stored = hold;
  },
};

const harnessHolds = () =>
  new HarnessHolds(holds, partial<HarnessLaunchPort>({}));

const heldFor = (cause: HoldCause) => {
  stored = HarnessHold.placed({
    workspaceId: WORKSPACE,
    harness: HARNESS,
    cause,
    resetsAt: RESET,
    now: NOW,
  });
};

describe('HarnessHolds.retriedIn for a usage limit (R11-P3-91)', () => {
  beforeEach(() => {
    stored = null;
  });

  it('lets one run through at once, before the limit resets', async () => {
    heldFor('usage-limit');
    const at = later(5 * MINUTE);

    expect(await harnessHolds().letsThrough(runOf(PROBE), at)).toBe(false);

    await harnessHolds().retriedIn(WORKSPACE, at);

    expect(await harnessHolds().letsThrough(runOf(PROBE), at)).toBe(true);
    expect(await harnessHolds().letsThrough(runOf(OTHER), at)).toBe(false);
  });

  it('lets every run through once the run let through ends without meeting the limit', async () => {
    heldFor('usage-limit');
    const at = later(5 * MINUTE);

    await harnessHolds().retriedIn(WORKSPACE, at);
    await harnessHolds().letsThrough(runOf(PROBE), at);
    await harnessHolds().ranPast(runOf(PROBE), later(6 * MINUTE));

    expect(
      await harnessHolds().letsThrough(runOf(OTHER), later(7 * MINUTE)),
    ).toBe(true);
  });

  it('holds again until the new reset when the run let through meets the limit again', async () => {
    heldFor('usage-limit');
    const at = later(5 * MINUTE);

    await harnessHolds().retriedIn(WORKSPACE, at);
    expect(await harnessHolds().letsThrough(runOf(PROBE), at)).toBe(true);
    await harnessHolds().struck(
      runOf(PROBE),
      'usage-limit',
      NEXT_RESET,
      later(6 * MINUTE),
    );

    expect(stored).toMatchObject({
      cause: 'usage-limit',
      until: NEXT_RESET,
      probe: null,
    });
    expect(
      await harnessHolds().letsThrough(runOf(OTHER), later(7 * MINUTE)),
    ).toBe(false);
  });

  it('still lets one run through for a rejected credential (R11-P3-14)', async () => {
    heldFor('rejected-credential');
    const at = later(5 * MINUTE);

    await harnessHolds().retriedIn(WORKSPACE, at);

    expect(await harnessHolds().letsThrough(runOf(PROBE), at)).toBe(true);
  });
});
