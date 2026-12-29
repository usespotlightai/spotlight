import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { JUNO, minutesAfter, NOON } from '@agents/domain/woken-agent.fake-spec';
import { describe, expect, it } from 'vitest';

const fresh = () =>
  AgentSpend.start({
    agentId: JUNO.id,
    workspaceId: JUNO.workspaceId,
    teamId: JUNO.teamId,
    month: SpendingMonth.at(NOON),
  });

const priced = (amount: number) =>
  RunPrice.of({ amount, currency: 'USD' }, { calls: 0, cost: null });

const spentOn = (...amounts: readonly number[]) =>
  amounts.reduce(
    (spend, amount, at) =>
      spend.reserve(`w${at}`, NOON).settle(`w${at}`, priced(amount), NOON),
    fresh(),
  );

const under = (dollars: number) => ({
  name: AgentName.of('Juno'),
  managedBy: 'app' as const,
  monthlyCeiling: MonthlyCeiling.of(dollars),
});

const keys = (spend: AgentSpend) => spend.charges.map((each) => each.key);

const kinds = (spend: AgentSpend) => spend.pullEvents().map((e) => e.kind);

const news = (spend: AgentSpend) =>
  kinds(spend).filter((kind) => kind !== 'agent-spend.charge-settled');

describe('AgentSpend', () => {
  it('has room as long as one more wake-up fits under the ceiling', () => {
    expect(spentOn(0.5).roomUnder(MonthlyCeiling.of(1))).toBe('yes');
    expect(spentOn(0.51).roomUnder(MonthlyCeiling.of(1))).toBe('no');
  });

  it('waits for the price of a run in flight before it says that there is no room', () => {
    const reserved = spentOn(0.4).reserve('next', NOON);

    expect(reserved.roomUnder(MonthlyCeiling.of(1))).toBe('not-yet');
    expect(
      reserved
        .settle('next', priced(0.1), NOON)
        .roomUnder(MonthlyCeiling.of(1)),
    ).toBe('yes');
  });

  it('counts only what is settled as spent', () => {
    expect(spentOn(2).reserve('next', NOON).spent).toBe(2);
  });

  it('reserves and settles each wake-up once', () => {
    const settled = fresh()
      .reserve('w', NOON)
      .reserve('w', NOON)
      .settle('w', priced(3), NOON);

    expect(settled.settle('w', priced(9), NOON)).toBe(settled);
    expect(settled.release('w', NOON)).toBe(settled);
    expect(settled.reserve('w', NOON)).toBe(settled);
    expect(settled.spent).toBe(3);
  });

  it('charges at least the reservation for a run without a known price, and says that it is an estimate', () => {
    const spend = fresh()
      .reserve('w', NOON)
      .settle('w', RunPrice.unknown, NOON);

    expect(spend.spent).toBe(0.5);
    expect(spend.estimated).toBe(true);
    expect(spentOn(1).estimated).toBe(false);
  });

  it('gives up on a price three hours after the end of the run, and not before', () => {
    const reserved = fresh().reserve('w', NOON);

    expect(reserved.giveUpOnPrice('w', NOON, minutesAfter(179))).toBe(reserved);
    expect(
      reserved.giveUpOnPrice('w', NOON, minutesAfter(180)).charges,
    ).toMatchObject([{ dollars: 0.5, state: 'settled', estimated: true }]);

    const paid = spentOn(3);

    expect(paid.giveUpOnPrice('w0', NOON, minutesAfter(600))).toBe(paid);
  });

  it('takes the price that comes after an estimate once, and never charges less for it', () => {
    const estimate = fresh()
      .reserve('w', NOON)
      .settle('w', RunPrice.unknown, NOON);
    const paid = estimate.settle('w', priced(20), NOON);

    expect(paid.spent).toBe(20);
    expect(paid.estimated).toBe(false);
    expect(paid.settle('w', priced(20), NOON)).toBe(paid);
    expect(estimate.settle('w', priced(0.2), NOON)).toBe(estimate);
    expect(estimate.settle('w', RunPrice.unknown, NOON)).toBe(estimate);
  });

  it('charges a run that began and the one that takes its place, and shares the reservation otherwise', () => {
    const reserved = fresh().reserve('wake', NOON);
    const first = { wakeUp: 'wake', run: 'run_1', by: 'run_2' };
    const second = { wakeUp: 'wake', run: 'run_2', by: 'run_3' };

    expect(reserved.overtake(first, false)).toBe(reserved);
    expect(fresh().overtake(first, true).charges).toEqual([]);

    const both = reserved.overtake(first, true);

    expect(
      both
        .settle(both.chargeOf('wake', 'run_2'), priced(4), NOON)
        .settle('run_1', priced(3), NOON).spent,
    ).toBe(7);

    const paid = reserved.settle('wake', priced(3), NOON).overtake(first, true);
    const third = paid.overtake(second, false);

    expect(keys(paid)).toEqual(['wake', 'run_2']);
    expect(keys(third)).toEqual(['wake', 'run_3']);
    expect(keys(paid.overtake(second, true))).toEqual([
      'wake',
      'run_2',
      'run_3',
    ]);
    expect(kinds(third)).toEqual(['agent-spend.charge-settled']);
  });

  it('gives a reservation back when no run began', () => {
    expect(fresh().reserve('w', NOON).release('w', NOON).charges).toEqual([]);
  });

  it('says once per ceiling that it is reached', () => {
    const reached = spentOn(50).weigh(under(50), NOON);

    expect(reached.stopped).toBe(true);
    expect(reached.weigh(under(50), NOON)).toBe(reached);

    const raised = reached.weigh(under(60), NOON);

    expect(raised.stopped).toBe(false);

    const lowered = raised.weigh(under(50), NOON);

    expect(lowered.stopped).toBe(true);
    expect(news(lowered)).toEqual([
      'agent-spend.ceiling-reached',
      'agent-spend.ceiling-lifted',
      'agent-spend.rest-began',
      'agent-spend.rest-ended',
    ]);
  });

  // The ceiling, and what may be spent before its own work rests.
  it.each([
    [1, 0],
    [2, 1],
    [3, 1.9],
    [10, 7.5],
    [50, 39.5],
  ])(
    'keeps a fifth of $%i for questions, and $0.50 at least',
    (ceiling, spent) => {
      const before = spentOn(spent).weigh(under(ceiling), NOON);
      const after = spentOn(spent + 0.01).weigh(under(ceiling), NOON);

      expect(before.resting).toBe(false);
      expect(before.roomForOwnWork(MonthlyCeiling.of(ceiling))).toBe('yes');
      expect(after.resting).toBe(true);
      expect(after.roomForOwnWork(MonthlyCeiling.of(ceiling))).toBe('no');
      expect(after.roomUnder(MonthlyCeiling.of(ceiling))).toBe('yes');
    },
  );

  it('rests only for spent money, not for what is reserved', () => {
    const reserved = spentOn(1).reserve('next', NOON);

    expect(reserved.weigh(under(2), NOON).resting).toBe(false);
    expect(reserved.roomForOwnWork(MonthlyCeiling.of(2))).toBe('not-yet');
  });

  it('says once per ceiling that it rests, and each time that it no longer does', () => {
    const resting = spentOn(40).weigh(under(50), NOON);

    expect(resting.weigh(under(50), NOON)).toBe(resting);

    const lowered = resting.weigh(under(100), NOON).weigh(under(50), NOON);

    expect(lowered.resting).toBe(true);
    expect(news(lowered)).toEqual([
      'agent-spend.rest-began',
      'agent-spend.rest-ended',
    ]);
  });

  it('no longer rests once the ceiling is reached or the month is over', () => {
    const resting = spentOn(40).weigh(under(50), NOON);
    const reached = resting.weigh(under(40), NOON);

    expect(reached).toMatchObject({ stopped: true, resting: false });
    expect(news(reached)).toEqual([
      'agent-spend.rest-began',
      'agent-spend.rest-ended',
      'agent-spend.ceiling-reached',
    ]);
    expect(spentOn(40).weigh(under(50), NOON).lift(NOON).resting).toBe(false);
  });

  it('keeps when it first rested until it neither rests nor stops', () => {
    const later = new Date(NOON.getTime() + 60_000);
    const resting = spentOn(40).weigh(under(50), NOON);
    const reached = resting.weigh(under(40), later);

    expect(resting.heldSince).toEqual(NOON);
    expect(reached.heldSince).toEqual(NOON);
    expect(reached.weigh(under(50), later).heldSince).toEqual(NOON);
    expect(reached.lift(later).heldSince).toBeNull();
  });

  it('lets the agent go on when the month is over', () => {
    const spend = spentOn(50).weigh(under(50), NOON);

    expect(spend.lift(NOON).stopped).toBe(false);
    expect(fresh().lift(NOON).pullEvents()).toEqual([]);
  });
});
