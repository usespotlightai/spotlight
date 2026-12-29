// Juno planned to look again at one o'clock, once. What becomes of it when nothing ran?
//
//   its turn comes, no run began    // → it takes its turn again a minute later
//   its turn comes, a run began and got lost    // → it is over: nothing does the work twice
//   its turn comes, its chat is gone    // → gone with a private chat, taken again in the team chat
import type { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { JUNO } from '@agents/domain/woken-agent.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf, lastOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { ANN_ID, RoutinesOfJuno } from './agent-routines';
import { noting, saying, seen, sequences } from './histories';

const NEWS = [
  'no run began',
  'a run began and got lost',
  'it was refused',
  'its chat is gone',
] as const;

type News = (typeof NEWS)[number];

type Step =
  | 'its turn comes'
  | { readonly of: 'the last turn' | 'the first turn'; readonly news: News };

const STEPS: readonly Step[] = [
  'its turn comes',
  ...(['the last turn', 'the first turn'] as const).flatMap((of) =>
    NEWS.map((news) => ({ of, news })),
  ),
];

interface History {
  readonly chat: 'of the team' | 'of Ann';
  readonly steps: readonly Step[];
}

// ---- What must happen ----

interface Expected {
  readonly state: 'waits' | 'over' | 'gone';
  readonly turns: number;
}

const mustBecome = (
  so: Expected,
  chat: History['chat'],
  step: Step,
): Expected => {
  if (so.state === 'gone') {
    return so;
  }

  if (step === 'its turn comes') {
    return so.state === 'waits' ? { state: 'over', turns: so.turns + 1 } : so;
  }

  const turn = step.of === 'the last turn' ? so.turns : 1;

  // Nothing is told of a turn that never came.
  if (so.turns === 0) {
    return so;
  }

  if (step.news === 'its chat is gone' && chat === 'of Ann') {
    return { ...so, state: 'gone' };
  }

  return step.news !== 'a run began and got lost' &&
    so.state === 'over' &&
    turn === so.turns
    ? { ...so, state: 'waits' }
    : so;
};

const BEGUN: Expected = { state: 'waits', turns: 0 };

// ---- What happens ----

const cameDue = (event: DomainEvent): event is RoutineCameDue =>
  event.kind === 'routine.came-due';

const happens = async ({ chat, steps }: History) => {
  const world = new RoutinesOfJuno('2027-01-04T12:00:00Z');
  const server = world.server();
  const { id } = await world.app.plan({
    agentId: JUNO.id,
    place:
      chat === 'of Ann'
        ? { kind: 'private', chatId: 'chat_1', personId: ANN_ID.value }
        : { kind: 'main' },
    title: 'Look again',
    instruction: 'Look at main.',
    schedule: { at: new Date('2027-01-04T13:00:00Z') },
    timezone: null,
    by: { kind: 'agent', runId: RunId.of('run_1') },
  });
  const turns = () => world.routines.told.filter(cameDue);

  world.after(59);

  for (const step of steps) {
    // It comes back within a minute, and not before.
    if (step === 'its turn comes') {
      await server.processDue();
      world.after(1);
      await server.processDue();
      continue;
    }

    const all = turns();
    const turn = step.of === 'the first turn' ? firstOf(all) : lastOf(all);

    if (!turn) {
      continue;
    }

    const about = [
      WakeUpId.of(turn.cause.key),
      JUNO,
      turn.place,
      [turn.cause],
    ] as const;

    switch (step.news) {
      case 'no run began':
        await server.lapse(new WakeUpLapsed(...about, false, world.now));
        break;
      case 'a run began and got lost':
        await server.lapse(new WakeUpLapsed(...about, true, world.now));
        break;
      case 'it was refused':
        await server.lose(about[3]);
        break;
      case 'its chat is gone':
        await server.loseConversation(
          new WakeUpCancelled(...about, 'conversation-gone', world.now),
        );
        break;
    }
  }

  const row = world.routines.rows.get(id);
  const states = { active: 'waits', finished: 'over', paused: 'paused' };
  const minutes = (moment: Date | null | undefined): number | null =>
    moment ? (moment.getTime() - world.now.getTime()) / 60_000 : null;

  return {
    state: row ? states[row.state] : 'gone',
    in: minutes(row?.nextDueAt),
    turns: turns().map(({ cause }) => cause.key.replace(`routine:${id}:`, '')),
  };
};

oracleProperty({
  id: 'agent-routine-follow-ups',
  law: {
    statement:
      'A follow-up takes one turn, and is over. When no run began for that turn, because its wake-up was refused or lapsed, or the team chat had to begin anew, it takes the turn again a minute later. When a run began, it stays over. Told of an earlier turn, or again, it changes nothing. One of a private chat goes with that chat.',
    authority:
      'Routine.loseTurn: ‘A follow-up takes it again, and a repeating routine goes on. Told again after a later turn, it changes nothing.’ Routine.loseConversation: ‘What was planned in a private chat goes with that chat, and nobody has to hear of it. The team chat always comes back’. WakeUp.lapse: ‘Began: a run worked on it, as far as anybody knows, so nothing does its work again.’',
    limits:
      'The news come from the oracle, not from wake-ups. Nobody stops the agent; that is agent-routine-turns. That it waits a minute is the code’s own.',
  },
  owns: [
    'src/contexts/agents/application/services/routine-turns.service.ts#RoutineTurns.lose',
    'src/contexts/agents/application/services/routine-turns.service.ts#RoutineTurns.lapse',
    'src/contexts/agents/application/services/routine-turns.service.ts#RoutineTurns.loseConversation',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.loseTurn',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.loseConversation',
  ],
  histories: (['of the team', 'of Ann'] as const).flatMap((chat) =>
    sequences(STEPS, chat === 'of the team' ? 4 : 3).map((steps): History => ({
      chat,
      steps,
    })),
  ),
  label: ({ chat, steps }) =>
    `in the chat ${chat}: ${
      steps
        .map((step) =>
          step === 'its turn comes' ? step : `${step.news} for ${step.of}`,
        )
        .join(', ') || 'nothing happens'
    }`,
  resolve: (history: History) => history,
  model: ({ chat, steps }) => {
    const { state, turns } = steps.reduce(
      (so, step) => mustBecome(so, chat, step),
      BEGUN,
    );

    return {
      state,
      in: state === 'waits' ? 1 : null,
      turns: Array.from({ length: turns }, (_, at) => String(at + 1)),
    };
  },
  driver: noting(async (history, observe) => {
    observe('follow-up', await happens(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'follow-up',
      'it takes a turn again only when nothing ran',
      seen(observations, 'follow-up'),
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
      name: 'it is over before its time',
      law: 'it takes a turn again only when nothing ran',
      history: { enumerated: 0 },
      corrupt: saying('follow-up', { state: 'over', in: null, turns: ['1'] }),
    },
  ],
});
