// Several routines of Juno are due, and a server looks. Which turns does it take, and what becomes of one whose wake-up
// closed before?
//
//   three are due    // → each takes its turn in this look
//   another server took the first    // → the others still take theirs
//   the database fails at the second    // → the first counts, and the server hears of the failure
import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import { RoutineVersionConflictError } from '@agents/domain/exceptions/routine-version-conflict.error';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import {
  WAKE_UP_STATES,
  type WakeUpState,
} from '@agents/domain/value-objects/wake-up-state';
import { JUNO } from '@agents/domain/woken-agent.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { ANN_ID, RoutinesOfJuno } from './agent-routines';
import { noting, saying, seen, sequences } from './histories';

const planned = (
  world: RoutinesOfJuno,
  schedule: { readonly cron: string } | { readonly at: Date },
) =>
  world.app.plan({
    agentId: JUNO.id,
    place: { kind: 'main' },
    title: 'Look',
    instruction: 'Look at main.',
    schedule,
    timezone: null,
    by: { kind: 'person', userId: ANN_ID },
  });

// ---- One look at several routines ----

const SAVES = ['saved', 'overtaken', 'failed'] as const;

type Save = (typeof SAVES)[number];

oracleProperty({
  id: 'agent-routine-looks',
  law: {
    statement:
      'A server that looks takes the turn of every routine that is due, not only of the first. One that another server took, or somebody changed, is left alone, and the others go on. Any other failure ends the look and is told, so that it is seen, and the turns that were not taken stay due.',
    authority:
      'RoutineTurns: ‘Takes the turns of routines that are due’, ‘Another replica took the turn, or somebody changed the routine.’ PendingJobWorker logs what a job throws, and looks again.',
    limits:
      'Up to four routines. Which of those that are due come first, and how many at most, is agent-routine-readings.',
  },
  owns: [
    'src/contexts/agents/application/services/routine-turns.service.ts#RoutineTurns.processDue',
  ],
  histories: sequences(SAVES, 4),
  label: (saves) => saves.join(', ') || 'none is due',
  resolve: (saves: readonly Save[]) => saves,
  model: (saves) => {
    const failsAt = saves.indexOf('failed');
    const looked = failsAt === -1 ? saves : saves.slice(0, failsAt);

    return {
      told: failsAt === -1 ? 'nothing' : 'the database is gone',
      turns: saves.map((save, at) =>
        at < looked.length && save === 'saved' ? 1 : 0,
      ),
    };
  },
  driver: noting(async (saves, observe) => {
    const world = new RoutinesOfJuno('2027-01-04T12:30:00Z');
    const ids: string[] = [];

    for (const save of saves) {
      const { id } = await planned(world, { cron: '0 * * * *' });

      ids.push(id);

      if (save !== 'saved') {
        world.routines.failing.set(
          id,
          save === 'overtaken'
            ? new RoutineVersionConflictError('Look')
            : new Error('the database is gone'),
        );
      }
    }

    world.after(30);

    let told = 'nothing';

    try {
      await world.server().processDue();
    } catch (error) {
      told = error instanceof Error ? error.message : 'something';
    }

    observe('look', {
      told,
      turns: ids.map((id) => world.routines.rows.get(id)?.turns),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'look',
      'it takes all that are due',
      seen(observations, 'look'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it took one',
      law: 'it takes all that are due',
      history: { enumerated: 0 },
      corrupt: saying('look', { told: 'nothing', turns: [1] }),
    },
  ],
});

// ---- A turn whose wake-up is there already ----

const cameDue = (event: DomainEvent): event is RoutineCameDue =>
  event.kind === 'routine.came-due';

oracleProperty({
  id: 'agent-routine-known-turns',
  law: {
    statement:
      'When the news of a turn arrives and its wake-up is there already, no second one is made. If that one was refused, a follow-up gets its turn back; otherwise it is over.',
    authority:
      'WakeUpCause: ‘Its key names the occurrence, so the same one wakes the agent only once.’ Routine.loseTurn: ‘No run began for the turn that this cause names. A follow-up takes it again’.',
    limits:
      'The news of the refusal itself, which gives the turn back too, is agent-routine-follow-ups.',
  },
  owns: [
    'src/contexts/agents/application/services/request-wake-ups.service.ts#RequestWakeUps.request',
    'src/contexts/agents/application/services/routine-turns.service.ts#RoutineTurns.wake',
  ],
  histories: WAKE_UP_STATES,
  label: (state) => `its wake-up is ${state}`,
  resolve: (state: WakeUpState) => state,
  model: (state) => ({
    wakeUps: 1,
    followUp: state === 'refused' ? 'active' : 'finished',
  }),
  driver: noting(async (state, observe) => {
    const world = new RoutinesOfJuno('2027-01-04T12:00:00Z');
    const { id } = await planned(world, {
      at: new Date('2027-01-04T13:00:00Z'),
    });

    world.after(60);
    await world.server().processDue();

    for (const due of world.routines.told.filter(cameDue)) {
      world.wakeUps.rows.set(
        'wake_1',
        WakeUp.rehydrate({
          id: WakeUpId.of('wake_1'),
          agent: JUNO,
          place: due.place,
          causes: [due.cause],
          state,
          lane: 0,
          runId: null,
          outcome: state === 'ended' ? 'spoke' : null,
          requestedAt: world.now,
          movedAt: world.now,
          closedAt: null,
          version: 1,
        }),
      );
      await world.server().wake(due);
    }

    observe('after', {
      wakeUps: world.wakeUps.rows.size,
      followUp: world.routines.rows.get(id)?.state,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after',
      'it wakes her once, or takes its turn again',
      seen(observations, 'after'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'she wakes twice',
      law: 'it wakes her once, or takes its turn again',
      history: { enumerated: 0 },
      corrupt: saying('after', { wakeUps: 2, followUp: 'finished' }),
    },
  ],
});
