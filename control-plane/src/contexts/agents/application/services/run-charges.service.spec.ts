import {
  AT_ONCE,
  juno,
  OneAgent,
  runFact,
  SpendsInMemory,
  WakeUpsInMemory,
} from '@agents/application/services/agents-in-memory.fake-spec';
import { RunCharges } from '@agents/application/services/run-charges.service';
import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { AgentSpendVersionConflictError } from '@agents/domain/exceptions/agent-spend-version-conflict.error';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { JUNO, NOON } from '@agents/domain/woken-agent.fake-spec';
import type { RunFacts } from '@runs/application/ports/run-facts.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('run_1');

const PRICE = RunPrice.of(
  { amount: 0.2, currency: 'USD' },
  { calls: 0, cost: null },
);

const begun = (
  facts: readonly RunFacts[] = [runFact(RUN, { started: true, ended: true })],
  agent: Agent | null = juno(),
) => {
  const wakeUps = new WakeUpsInMemory();
  const spends = new SpendsInMemory();

  return {
    wakeUps,
    spends,
    charges: new RunCharges(
      new OneAgent(agent).port,
      spends.port,
      wakeUps.port,
      { of: async () => facts },
      AT_ONCE,
      { now: () => NOON, sleep: async () => {} },
    ),
    // A wake-up with its reservation and its run.
    woken: async () => {
      const wakeUp = (await wakeUps.waiting('wake_1'))
        .admit(NOON)
        .start(RUN, NOON);

      await wakeUps.port.save(wakeUp);
      await spends.port.save(
        AgentSpend.start({
          agentId: JUNO.id,
          workspaceId: JUNO.workspaceId,
          teamId: JUNO.teamId,
          month: SpendingMonth.at(NOON),
        }).reserve('wake_1', NOON),
      );
    },
    end: async () => {
      const wakeUp = firstOf(wakeUps.stored);

      if (wakeUp) {
        await wakeUps.port.save(wakeUp.end('spoke', NOON));
      }
    },
  };
};

describe('RunCharges', () => {
  it('charges a run that no wake-up started once', async () => {
    const { charges, spends } = begun();

    await charges.charge({ agentId: JUNO.id, runId: RUN });
    await charges.charge({ agentId: JUNO.id, runId: RUN });
    await charges.settle(RUN, PRICE);
    await charges.settle(RUN, RunPrice.unknown);

    expect(spends.charges).toEqual([['run_1', 'settled', 0.2]]);
  });

  it('charges nothing to an agent that is gone', async () => {
    const { charges, spends } = begun([], null);

    await charges.charge({ agentId: JUNO.id, runId: RUN });

    expect(spends.stored).toEqual([]);
  });

  it('puts the price of the run in the place of what its wake-up reserved', async () => {
    const { charges, spends, woken } = begun();

    await woken();
    await charges.settle(RUN, PRICE);

    expect(spends.charges).toEqual([['wake_1', 'settled', 0.2]]);
  });

  it('keeps the reservation while another run may take the wake-up, and gives it back when none began', async () => {
    const { charges, spends, woken, end } = begun([
      runFact(RUN, { started: false, ended: true }),
    ]);

    await woken();
    await charges.settle(RUN, RunPrice.unknown);
    expect(spends.charges).toEqual([['wake_1', 'reserved', 0.5]]);

    await end();
    await charges.settle(RUN, RunPrice.unknown);
    expect(spends.charges).toEqual([]);
  });

  it('charges the reservation for a run whose price never came, also when nobody knows the run', async () => {
    const { charges, spends, woken, end } = begun([]);

    await woken();
    await charges.settleForgotten('wake_1');
    expect(spends.charges).toEqual([['wake_1', 'reserved', 0.5]]);

    await end();
    await charges.settleForgotten('wake_1');
    expect(spends.charges).toEqual([['wake_1', 'settled', 0.5]]);
  });

  it('tries again when somebody else charged the month meanwhile', async () => {
    const { charges, spends } = begun();
    const { save } = spends.port;
    let refused = 0;

    spends.port.save = async (saved) => {
      if (refused < 2) {
        refused += 1;
        throw new AgentSpendVersionConflictError();
      }

      await save(saved);
    };
    await charges.charge({ agentId: JUNO.id, runId: RUN });

    expect(refused).toBe(2);
    expect(spends.charges).toHaveLength(1);
  });
});
