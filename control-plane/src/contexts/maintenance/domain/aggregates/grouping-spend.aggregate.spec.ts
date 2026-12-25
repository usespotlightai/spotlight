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
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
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

  describe('read back from what was stored', () => {
    const EMPTY = {
      teamId: TeamId.of('team_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      month: '2026-11',
      spentUsd: 0,
      sessions: 0,
      unpriced: 0,
      estimated: 0,
      reserved: [],
      version: 0,
    };

    it('takes a month with nothing spent, and one whose every session has no price of its own', () => {
      expect(GroupingSpend.rehydrate(EMPTY).allows(CAP)).toBe(true);

      const unpriced = GroupingSpend.rehydrate({
        ...EMPTY,
        spentUsd: CAP,
        sessions: 3,
        unpriced: 1,
        estimated: 2,
        reserved: ['a', 'b'],
        version: 4,
      });

      expect(unpriced.allows(CAP)).toBe(false);
      expect(unpriced.reserved).toEqual(['a', 'b']);
    });

    it.each([
      { version: -1 },
      { spentUsd: -0.01 },
      { sessions: -1, unpriced: 0 },
      { sessions: 1, unpriced: -1 },
      { sessions: 1, estimated: -1 },
      { sessions: 1, unpriced: 1, estimated: 1 },
      { reserved: ['a', 'a'] },
      { month: '2026-13' },
    ])('refuses %o', (wrong) => {
      expect(() => GroupingSpend.rehydrate({ ...EMPTY, ...wrong })).toThrow(
        InconsistentStateError,
      );
    });
  });
});
