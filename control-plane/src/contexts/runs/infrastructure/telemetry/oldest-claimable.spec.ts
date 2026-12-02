import { oldestClaimableByWorkspace } from '@runs/infrastructure/telemetry/oldest-claimable';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-07T12:00:00Z');
const LATER = new Date('2026-11-07T12:05:00Z');
const EARLIER = new Date('2026-11-07T11:55:00Z');

const queued = {
  state: 'queued' as const,
  claimableFrom: null,
  reservedUntil: null,
};

describe('the oldest claimable run of each workspace', () => {
  const waiting = (workspaceId: string, queuedAt: Date) => ({
    ...queued,
    workspaceId,
    queuedAt,
  });

  it('keeps the earliest queued run for each workspace', () => {
    expect(
      oldestClaimableByWorkspace(
        [waiting('w-1', NOW), waiting('w-1', EARLIER), waiting('w-2', NOW)],
        NOW,
      ),
    ).toEqual(
      new Map([
        ['w-1', EARLIER],
        ['w-2', NOW],
      ]),
    );
  });

  it('leaves out a run that cannot be claimed yet', () => {
    expect(
      oldestClaimableByWorkspace(
        [
          { ...waiting('w-1', EARLIER), claimableFrom: LATER },
          waiting('w-1', NOW),
          { ...waiting('w-2', EARLIER), claimableFrom: LATER },
        ],
        NOW,
      ),
    ).toEqual(new Map([['w-1', NOW]]));
  });

  it('has no workspace when no run waits', () => {
    expect(oldestClaimableByWorkspace([], NOW).size).toBe(0);
  });
});
