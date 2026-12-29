import { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import {
  AT_ONCE,
  juno,
  OneAgent,
  runFact,
  SpendsInMemory,
  WakeUpsInMemory,
} from '@agents/application/services/agents-in-memory.fake-spec';
import { AgentsUpkeep } from '@agents/application/services/agents-upkeep.service';
import type { LateQuestions } from '@agents/application/services/late-questions.service';
import { RunCharges } from '@agents/application/services/run-charges.service';
import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import { WakeUpVersionConflictError } from '@agents/domain/exceptions/wake-up-version-conflict.error';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { JUNO, minutesAfter, NOON } from '@agents/domain/woken-agent.fake-spec';
import type { RunFacts } from '@runs/application/ports/run-facts.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const spendAt = (moment: Date) =>
  AgentSpend.start({
    agentId: JUNO.id,
    workspaceId: JUNO.workspaceId,
    teamId: JUNO.teamId,
    month: SpendingMonth.at(moment),
  });

const begun = (now: Date, facts: readonly RunFacts[] = [], agent = juno()) => {
  const wakeUps = new WakeUpsInMemory();
  const spends = new SpendsInMemory();
  const clock = { now: () => now, sleep: async () => {} };
  const runs = { of: async () => facts };
  const agents = new OneAgent(agent).port;
  const upkeep = new AgentsUpkeep(
    wakeUps.port,
    spends.port,
    new AgentCeiling(agents, spends.port, clock),
    new RunCharges(agents, spends.port, wakeUps.port, runs, AT_ONCE, clock),
    runs,
    clock,
    partial<LateQuestions>({ giveUp: async () => {} }),
  );
  const admitted = async (id: string, run?: string) => {
    const wakeUp = (await wakeUps.waiting(id)).admit(0, NOON);

    await wakeUps.port.save(
      run === undefined ? wakeUp : wakeUp.start(RunId.of(run), NOON),
    );
  };

  return { wakeUps, spends, upkeep, admitted };
};

describe('AgentsUpkeep', () => {
  it('gives up after two hours on a wake-up that has no run, or whose run ended', async () => {
    const { wakeUps, upkeep, admitted } = begun(minutesAfter(121), [
      runFact(RunId.of('ended'), { started: false, ended: true }),
      runFact(RunId.of('works'), { started: true, ended: false }),
    ]);

    await admitted('wake_1');
    await admitted('wake_2', 'ended');
    await admitted('wake_3', 'works');
    await upkeep.processDue();

    expect(
      ['wake_1', 'wake_2', 'wake_3'].map((id) => wakeUps.state(id)),
    ).toEqual(['lapsed', 'lapsed', 'started']);
  });

  it('gives up on none before', async () => {
    const { wakeUps, upkeep, admitted } = begun(minutesAfter(119));

    await admitted('wake_1');
    await upkeep.processDue();

    expect(wakeUps.state('wake_1')).toBe('admitted');
  });

  it('reaches the last one behind many whose runs still work', async () => {
    const working = Array.from({ length: 150 }, (_, at) =>
      String(at).padStart(3, '0'),
    );
    const { wakeUps, upkeep, admitted } = begun(
      minutesAfter(121),
      working.map((each) =>
        runFact(RunId.of(each), { started: true, ended: false }),
      ),
    );

    for (const each of working) {
      await admitted(`wake_${each}`, each);
    }

    await admitted('wake_zzz');
    await upkeep.processDue();

    expect(wakeUps.state('wake_zzz')).toBe('lapsed');
  });

  it('goes on with the others when somebody moved one meanwhile', async () => {
    const { wakeUps, upkeep, admitted } = begun(minutesAfter(121));

    await admitted('wake_1');
    await admitted('wake_2');

    const { save } = wakeUps.port;

    wakeUps.port.save = async (saved) => {
      if (saved.id.value === 'wake_1') {
        throw new WakeUpVersionConflictError();
      }

      await save(saved);
    };
    await upkeep.processDue();

    expect(wakeUps.state('wake_1')).toBe('admitted');
    expect(wakeUps.state('wake_2')).toBe('lapsed');
  });

  it('charges what was reserved when no price came for three hours', async () => {
    const { spends, upkeep } = begun(minutesAfter(181));

    await spends.port.save(spendAt(NOON).reserve('run_1', NOON));
    await upkeep.processDue();

    expect(spends.charges).toEqual([['run_1', 'settled', 0.5]]);
  });

  it('lets an agent go on in a new month', async () => {
    const nextMonth = new Date('2027-02-01T00:01:00.000Z');
    const { spends, upkeep } = begun(nextMonth);

    await spends.port.save(
      spendAt(NOON)
        .reserve('run_1', NOON)
        .settle(
          'run_1',
          RunPrice.of(
            { amount: 0.9, currency: 'USD' },
            { calls: 0, cost: null },
          ),
          NOON,
        )
        .weigh(juno({ monthlyCeiling: MonthlyCeiling.of(1) }), NOON),
    );
    await upkeep.processDue();

    expect(spends.stored.map((each) => each.stopped)).toEqual([false]);
    expect(spends.kinds).toContain('agent-spend.ceiling-lifted');
  });

  it('ends a rest that has no reason any more, and no other', async () => {
    const resting = spendAt(NOON)
      .reserve('run_1', NOON)
      .settle(
        'run_1',
        RunPrice.of({ amount: 4, currency: 'USD' }, { calls: 0, cost: null }),
        NOON,
      )
      .weigh(juno({ monthlyCeiling: MonthlyCeiling.of(5) }), NOON);

    // Raised to $20 by a server that knows of no rest.
    const raised = begun(minutesAfter(1));

    await raised.spends.port.save(resting);
    await raised.upkeep.processDue();

    expect(raised.spends.stored.map((each) => each.resting)).toEqual([false]);
    expect(raised.spends.kinds).toContain('agent-spend.rest-ended');

    const kept = begun(
      minutesAfter(1),
      [],
      juno({ monthlyCeiling: MonthlyCeiling.of(5) }),
    );

    await kept.spends.port.save(resting);
    await kept.upkeep.processDue();

    expect(kept.spends.stored.map((each) => each.resting)).toEqual([true]);
  });

  it('lets the own work of an agent go on in a new month', async () => {
    const { spends, upkeep } = begun(new Date('2027-02-01T00:01:00.000Z'));

    await spends.port.save(
      spendAt(NOON)
        .reserve('run_1', NOON)
        .settle(
          'run_1',
          RunPrice.of(
            { amount: 0.3, currency: 'USD' },
            { calls: 0, cost: null },
          ),
          NOON,
        )
        .weigh(juno({ monthlyCeiling: MonthlyCeiling.of(1) }), NOON),
    );
    expect(spends.stored.map((each) => each.resting)).toEqual([true]);
    await upkeep.processDue();

    expect(spends.stored.map((each) => each.resting)).toEqual([false]);
    expect(spends.kinds).toContain('agent-spend.rest-ended');
    expect(spends.kinds).not.toContain('agent-spend.ceiling-lifted');
  });
});
