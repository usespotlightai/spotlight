import { UsageLimitHold } from '@runs/domain/value-objects/usage-limit-hold.vo';
import { UsageLimit } from '@runs/domain/value-objects/usage-limit.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const at = (iso: string) => new Date(iso);

const limit = (message: string, resetsAt: string, resetKnown = true) =>
  UsageLimit.rehydrate({ message, resetsAt: at(resetsAt), resetKnown });

const WEEKLY = limit(
  "You've hit your weekly limit · resets 3pm (UTC)",
  '2026-11-30T15:00:00Z',
);

const held = () =>
  UsageLimitHold.started({
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('claude-code'),
    limit: WEEKLY,
    runId: RunId.of('run_1'),
    at: at('2026-11-30T03:00:00Z'),
  });

describe('UsageLimitHold', () => {
  it('is in force until the limit resets', () => {
    expect(held().inForceAt(at('2026-11-30T14:59:59Z'))).toBe(true);
    expect(held().inForceAt(at('2026-11-30T15:00:00Z'))).toBe(false);
  });

  it('moves to a later reset and takes that limit’s message, keeping its start and its run', () => {
    const later = limit(
      'Claude AI usage limit reached',
      '2026-12-02T15:00:00Z',
    );

    const moved = held().hit(
      later,
      RunId.of('run_2'),
      at('2026-11-30T04:00:00Z'),
    );

    expect(moved.limit).toBe(later);
    expect(moved.since).toEqual(at('2026-11-30T03:00:00Z'));
    expect(moved.runId.value).toBe('run_1');
  });

  it('keeps its limit and that limit’s message when a run hits an earlier reset', () => {
    const sooner = limit(
      'Claude usage limit reached.',
      '2026-11-30T05:00:00Z',
      false,
    );

    const kept = held().hit(
      sooner,
      RunId.of('run_2'),
      at('2026-11-30T04:00:00Z'),
    );

    expect(kept.limit).toBe(WEEKLY);
    expect(kept.limit.message).toBe(
      "You've hit your weekly limit · resets 3pm (UTC)",
    );
  });

  it('starts again when the hold has already ended', () => {
    const next = limit(
      'Claude usage limit reached.',
      '2026-12-01T17:00:00Z',
      false,
    );

    const again = held().hit(
      next,
      RunId.of('run_3'),
      at('2026-12-01T16:00:00Z'),
    );

    expect(again.limit).toBe(next);
    expect(again.since).toEqual(at('2026-12-01T16:00:00Z'));
    expect(again.runId.value).toBe('run_3');
  });
});
