import {
  ESTIMATED,
  ESTIMATED_SESSION_USD,
  GroupingSpend,
  MONTHLY_GROUPING_CAP_USD,
  nextMonthStart,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { InvalidGroupingSpendError } from '@maintenance/domain/exceptions/invalid-grouping-spend.error';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T10:00:00.000Z');

const none = () =>
  GroupingSpend.none({
    teamId: TeamId.of('team_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    at: NOW,
  });

const usd = (amount: number) => reported({ amount, currency: 'USD' });

const refuses = (spend: GroupingSpend, session: string): boolean => {
  try {
    spend.reserve(session);
    return false;
  } catch (error) {
    return error instanceof InvalidGroupingSpendError;
  }
};

describe('a team’s grouping spend', () => {
  it('counts per calendar month', () => {
    expect(none().month).toBe('2026-11');
    expect(nextMonthStart(NOW)).toEqual(new Date('2026-12-01T00:00:00.000Z'));
  });

  it('allows sessions until the cap is spent', () => {
    const near = none()
      .reserve('a')
      .settled('a', usd(MONTHLY_GROUPING_CAP_USD - 0.01));

    expect(near.allows).toBe(true);
    expect(near.reserve('b').settled('b', usd(0.01)).allows).toBe(false);
    expect(near.sessions).toBe(1);
  });

  it('counts a reserved session towards the cap before it is priced', () => {
    const near = none()
      .reserve('a')
      .settled('a', usd(MONTHLY_GROUPING_CAP_USD - ESTIMATED_SESSION_USD));

    const reserved = near.reserve('b');

    expect(reserved.spentUsd).toBe(near.spentUsd);
    expect(reserved.allows).toBe(false);
    expect(() => reserved.reserve('c')).toThrow(InvalidGroupingSpendError);
  });

  it('reserves a session once and settles it once', () => {
    const reserved = none().reserve('a');

    expect(reserved.reserve('a')).toBe(reserved);
    expect(() => reserved.settled('a', usd(1)).settled('a', usd(1))).toThrow(
      InvalidGroupingSpendError,
    );
    expect(() => none().settled('a', usd(1))).toThrow(
      InvalidGroupingSpendError,
    );
  });

  it('charges a session that ran with no price in USD at the estimate and counts it unpriced', () => {
    const charged = none()
      .reserve('a')
      .reserve('b')
      .settled('a', reported({ amount: 900, currency: 'JPY' }))
      .settled('b', reported(null));

    expect(charged.spentUsd).toBe(2 * ESTIMATED_SESSION_USD);
    expect(charged.unpriced).toBe(2);
    expect(charged.estimated).toBe(0);
    expect(charged.sessions).toBe(2);
    expect(charged.reserved).toEqual([]);
  });

  it('charges a session whose cost was never reported at the estimate and counts it estimated, not unpriced', () => {
    const charged = none().reserve('a').settled('a', ESTIMATED);

    expect(charged.spentUsd).toBe(ESTIMATED_SESSION_USD);
    expect(charged.estimated).toBe(1);
    expect(charged.unpriced).toBe(0);
    expect(charged.sessions).toBe(1);
  });

  it('charges a failed session its reported cost', () => {
    const charged = none().reserve('a').settled('a', usd(0.03));

    expect(charged.spentUsd).toBe(0.03);
    expect(charged.unpriced).toBe(0);
    expect(charged.estimated).toBe(0);
  });

  it('stops a team that only spends in another currency at the cap', () => {
    let spend = none();
    for (let session = 0; session < 20; session += 1) {
      spend = spend
        .reserve(`s${session}`)
        .settled(`s${session}`, reported({ amount: 1, currency: 'EUR' }));
    }

    expect(spend.allows).toBe(false);
  });

  it('counts only a cost of zero or more', () => {
    expect(() => none().reserve('a').settled('a', usd(-1))).toThrow(
      InvalidGroupingSpendError,
    );
  });

  it('never orders past the cap however reservations and settlements interleave', () => {
    const step = fc.oneof(
      fc.record({ kind: fc.constant('reserve' as const) }),
      fc.record({
        kind: fc.constant('settle' as const),
        pick: fc.nat(),
        cost: fc.oneof(
          fc.double({ min: 0, max: 2, noNaN: true }),
          fc.constantFrom('unpriced' as const, 'estimated' as const),
        ),
      }),
    );

    fc.assert(
      fc.property(fc.array(step, { maxLength: 80 }), (steps) => {
        let spend = none();
        let ordered = 0;
        let charged = 0;
        const refusedPastCap: boolean[] = [];
        const orderedUnderCap: boolean[] = [];

        for (const each of steps) {
          if (each.kind === 'reserve') {
            if (!spend.allows) {
              refusedPastCap.push(refuses(spend, `s${ordered}`));
              continue;
            }
            orderedUnderCap.push(
              spend.spentUsd + spend.reservedUsd < MONTHLY_GROUPING_CAP_USD,
            );
            spend = spend.reserve(`s${ordered}`);
            ordered += 1;
            continue;
          }

          const held = spend.reserved;

          if (held.length === 0) {
            continue;
          }

          const session = held[each.pick % held.length];
          if (each.cost === 'unpriced') {
            spend = spend.settled(session, reported(null));
            charged += ESTIMATED_SESSION_USD;
          } else if (each.cost === 'estimated') {
            spend = spend.settled(session, ESTIMATED);
            charged += ESTIMATED_SESSION_USD;
          } else {
            spend = spend.settled(session, usd(each.cost));
            charged += each.cost;
          }
        }

        expect(refusedPastCap.every(Boolean)).toBe(true);
        expect(orderedUnderCap.every(Boolean)).toBe(true);
        expect(spend.sessions + spend.reserved.length).toBe(ordered);
        expect(spend.spentUsd).toBeCloseTo(charged, 9);
        expect(new Set(spend.reserved).size).toBe(spend.reserved.length);
        expect(spend.unpriced + spend.estimated).toBeLessThanOrEqual(
          spend.sessions,
        );
      }),
    );
  });
});
