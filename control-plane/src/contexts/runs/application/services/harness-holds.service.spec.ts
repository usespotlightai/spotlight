import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { HarnessHolds } from '@runs/application/services/harness-holds.service';
import { HarnessHold } from '@runs/domain/aggregates/harness-hold.aggregate';
import { HarnessRetryCooldownError } from '@runs/domain/exceptions/harness-retry-cooldown.error';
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
const CLAUDE = HarnessId.of('claude-code');
const CODEX = HarnessId.of('codex');
const PROBE = RunId.of('run_probe');
const OTHER = RunId.of('run_other');

const runOf = (id: RunId, harness = CLAUDE) => ({
  id,
  workspaceId: WORKSPACE,
  harness,
});

let stored: Map<string, HarnessHold>;

const holds: HarnessHoldRepository = {
  find: async (_workspace, harness) => stored.get(harness.value) ?? null,
  in: async () => [...stored.values()],
  save: async (hold) => {
    stored.set(hold.harness.value, hold);
  },
};

const harnessHolds = () =>
  new HarnessHolds(holds, partial<HarnessLaunchPort>({}));

const heldFor = (cause: HoldCause, harness = CLAUDE) => {
  stored.set(
    harness.value,
    HarnessHold.placed({
      workspaceId: WORKSPACE,
      harness,
      cause,
      resetsAt: RESET,
      now: NOW,
    }),
  );
};

const limitMetAgainBy = async (runId: RunId, at: Date) =>
  harnessHolds().struck(runOf(runId), 'usage-limit', NEXT_RESET, at);

describe('HarnessHolds.probeLeft (R11-P3-4)', () => {
  beforeEach(() => {
    stored = new Map();
  });

  it('keeps the next attempt of a run as the one let through when word that the attempt before left comes late', async () => {
    heldFor('usage-limit');
    const left = RESET;
    const claimedAgain = new Date(RESET.getTime() + 100);

    expect(await harnessHolds().letsThrough(runOf(PROBE), claimedAgain)).toBe(
      true,
    );
    await harnessHolds().probeLeft(WORKSPACE, PROBE, left);
    expect(await harnessHolds().letsThrough(runOf(OTHER), claimedAgain)).toBe(
      false,
    );

    await harnessHolds().probeLeft(WORKSPACE, PROBE, later(5 * 60 * MINUTE));
    expect(await harnessHolds().letsThrough(runOf(OTHER), claimedAgain)).toBe(
      true,
    );
  });
});

describe('HarnessHolds.retriedIn for a usage limit (R11-P3-91)', () => {
  beforeEach(() => {
    stored = new Map();
  });

  it('lets one run through at once, before the limit resets', async () => {
    heldFor('usage-limit');
    const at = later(5 * MINUTE);

    expect(await harnessHolds().letsThrough(runOf(PROBE), at)).toBe(false);

    await harnessHolds().retriedIn(WORKSPACE, CLAUDE, at);

    expect(await harnessHolds().letsThrough(runOf(PROBE), at)).toBe(true);
    expect(await harnessHolds().isRetryProbe(runOf(PROBE))).toBe(true);
    expect(await harnessHolds().letsThrough(runOf(OTHER), at)).toBe(false);
  });

  it('lets every run through once the run let through ends without meeting the limit', async () => {
    heldFor('usage-limit');
    const at = later(5 * MINUTE);

    await harnessHolds().retriedIn(WORKSPACE, CLAUDE, at);
    await harnessHolds().letsThrough(runOf(PROBE), at);
    await harnessHolds().ranPast(runOf(PROBE), later(6 * MINUTE));

    expect(
      await harnessHolds().letsThrough(runOf(OTHER), later(7 * MINUTE)),
    ).toBe(true);
  });

  it('holds again until the new reset, with no strike, when the run let through meets the limit again', async () => {
    heldFor('usage-limit');
    const at = later(5 * MINUTE);

    await harnessHolds().retriedIn(WORKSPACE, CLAUDE, at);
    expect(await harnessHolds().letsThrough(runOf(PROBE), at)).toBe(true);
    await limitMetAgainBy(PROBE, later(6 * MINUTE));

    expect(stored.get(CLAUDE.value)).toMatchObject({
      cause: 'usage-limit',
      until: NEXT_RESET,
      strikes: 1,
      probe: null,
    });
    expect(
      await harnessHolds().letsThrough(runOf(OTHER), later(7 * MINUTE)),
    ).toBe(false);
  });

  it('refuses a second retry for a few minutes after the first met the limit again', async () => {
    heldFor('usage-limit');
    const at = later(5 * MINUTE);

    await harnessHolds().retriedIn(WORKSPACE, CLAUDE, at);
    await harnessHolds().letsThrough(runOf(PROBE), at);
    await limitMetAgainBy(PROBE, later(6 * MINUTE));
    await expect(
      harnessHolds().retriedIn(WORKSPACE, CLAUDE, later(8 * MINUTE)),
    ).rejects.toThrow(HarnessRetryCooldownError);

    expect(
      await harnessHolds().letsThrough(runOf(OTHER), later(8 * MINUTE)),
    ).toBe(false);

    await harnessHolds().retriedIn(WORKSPACE, CLAUDE, later(12 * MINUTE));

    expect(
      await harnessHolds().letsThrough(runOf(OTHER), later(12 * MINUTE)),
    ).toBe(true);
  });

  it('retries only the harness named, and leaves another held harness held', async () => {
    heldFor('usage-limit', CLAUDE);
    heldFor('rejected-credential', CODEX);
    const at = later(5 * MINUTE);

    await harnessHolds().retriedIn(WORKSPACE, CODEX, at);

    expect(await harnessHolds().letsThrough(runOf(PROBE, CODEX), at)).toBe(
      true,
    );
    expect(await harnessHolds().letsThrough(runOf(OTHER, CLAUDE), at)).toBe(
      false,
    );
  });

  it('still lets one run through for a rejected credential (R11-P3-14)', async () => {
    heldFor('rejected-credential');
    const at = later(5 * MINUTE);

    await harnessHolds().retriedIn(WORKSPACE, CLAUDE, at);

    expect(await harnessHolds().letsThrough(runOf(PROBE), at)).toBe(true);
  });
});
