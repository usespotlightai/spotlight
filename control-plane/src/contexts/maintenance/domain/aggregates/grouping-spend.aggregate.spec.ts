import {
  ESTIMATED,
  ESTIMATED_SESSION_USD,
  GroupingSpend,
  GROUPING_CAP_PER_LINE_USD,
  groupingCapOf,
  nextMonthStart,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { InvalidGroupingSpendError } from '@maintenance/domain/exceptions/invalid-grouping-spend.error';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T10:00:00.000Z');

const CAP = GROUPING_CAP_PER_LINE_USD;

const none = () =>
  GroupingSpend.none({
    teamId: TeamId.of('team_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    at: NOW,
  });

const usd = (amount: number) => reported({ amount, currency: 'USD' });

const refuses = (spend: GroupingSpend, session: string): boolean => {
  try {
    spend.reserve(session, CAP);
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
      .reserve('a', CAP)
      .settled('a', usd(CAP - 0.01));

    expect(near.allows(CAP)).toBe(true);
    expect(near.reserve('b', CAP).settled('b', usd(0.01)).allows(CAP)).toBe(
      false,
    );
    expect(near.sessions).toBe(1);
  });

  it('counts a reserved session towards the cap before it is priced', () => {
    const near = none()
      .reserve('a', CAP)
      .settled('a', usd(CAP - ESTIMATED_SESSION_USD));

    const reserved = near.reserve('b', CAP);

    expect(reserved.spentUsd).toBe(near.spentUsd);
    expect(reserved.allows(CAP)).toBe(false);
    expect(() => reserved.reserve('c', CAP)).toThrow(InvalidGroupingSpendError);
  });

  it('reserves a session once and settles it once', () => {
    const reserved = none().reserve('a', CAP);

    expect(reserved.reserve('a', CAP)).toBe(reserved);
    expect(() => reserved.settled('a', usd(1)).settled('a', usd(1))).toThrow(
      InvalidGroupingSpendError,
    );
    expect(() => none().settled('a', usd(1))).toThrow(
      InvalidGroupingSpendError,
    );
  });

  it('charges a session that ran with no price in USD at the estimate and counts it unpriced', () => {
    const charged = none()
      .reserve('a', CAP)
      .reserve('b', CAP)
      .settled('a', reported({ amount: 900, currency: 'JPY' }))
      .settled('b', reported(null));

    expect(charged.spentUsd).toBe(2 * ESTIMATED_SESSION_USD);
    expect(charged.unpriced).toBe(2);
    expect(charged.estimated).toBe(0);
    expect(charged.sessions).toBe(2);
    expect(charged.reserved).toEqual([]);
  });

  it('charges a session whose cost was never reported at the estimate and counts it estimated, not unpriced', () => {
    const charged = none().reserve('a', CAP).settled('a', ESTIMATED);

    expect(charged.spentUsd).toBe(ESTIMATED_SESSION_USD);
    expect(charged.estimated).toBe(1);
    expect(charged.unpriced).toBe(0);
    expect(charged.sessions).toBe(1);
  });

  it('charges a failed session its reported cost', () => {
    const charged = none().reserve('a', CAP).settled('a', usd(0.03));

    expect(charged.spentUsd).toBe(0.03);
    expect(charged.unpriced).toBe(0);
    expect(charged.estimated).toBe(0);
  });

  it('stops a team that only spends in another currency at the cap', () => {
    let spend = none();
    for (let session = 0; session < 20; session += 1) {
      spend = spend
        .reserve(`s${session}`, CAP)
        .settled(`s${session}`, reported({ amount: 1, currency: 'EUR' }));
    }

    expect(spend.allows(CAP)).toBe(false);
  });

  it('caps a team at so much for each of its lines, and at one line’s worth with none', () => {
    expect(groupingCapOf(0)).toBe(CAP);
    expect(groupingCapOf(1)).toBe(CAP);
    expect(groupingCapOf(7)).toBe(7 * CAP);

    const spentOneLine = none().reserve('a', CAP).settled('a', usd(CAP));

    expect(spentOneLine.allows(CAP)).toBe(false);
    expect(spentOneLine.allows(groupingCapOf(2))).toBe(true);
  });

  it('holds a refused task until next month once the cap is spent, and only briefly while sessions are reserved', () => {
    const spent = none().reserve('a', CAP).settled('a', usd(CAP));
    const reservedOnly = Array.from({ length: 20 }, (_, at) => `s${at}`).reduce(
      (spend, session) => spend.reserve(session, CAP),
      none(),
    );

    expect(spent.spent(CAP)).toBe(true);
    expect(spent.heldUntil(CAP, NOW)).toEqual(nextMonthStart(NOW));
    expect(reservedOnly.allows(CAP)).toBe(false);
    expect(reservedOnly.spent(CAP)).toBe(false);
    expect(reservedOnly.heldUntil(CAP, NOW).getTime()).toBeLessThan(
      NOW.getTime() + 60 * 60 * 1000,
    );
  });

  it('counts only a cost of zero or more', () => {
    expect(() => none().reserve('a', CAP).settled('a', usd(-1))).toThrow(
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
            if (!spend.allows(CAP)) {
              refusedPastCap.push(refuses(spend, `s${ordered}`));
              continue;
            }
            orderedUnderCap.push(spend.spentUsd + spend.reservedUsd < CAP);
            spend = spend.reserve(`s${ordered}`, CAP);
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
