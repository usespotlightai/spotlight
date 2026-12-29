// Juno has a routine for each full hour or every five minutes, or a follow-up at one o'clock, and it is one o'clock. How often does she wake?
//
//   two servers look, the news arrives, the news arrives again    // → once
//   she is paused, a server looks, she is resumed, two hours pass, a server looks    // → a routine: once, for the last turn
//   the same with a follow-up    // → once, and late
//   a follow-up finds her paused, she is resumed, and the same news arrives again    // → once, when its turn comes again
import { juno } from '@agents/application/services/agents-in-memory.fake-spec';
import type { RoutineTurns } from '@agents/application/services/routine-turns.service';
import type { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import { JUNO } from '@agents/domain/woken-agent.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { ANN_ID, RoutinesOfJuno, toldOf } from './agent-routines';
import { noting, saying, seen, upToFourSteps } from './histories';

const STEPS = [
  'a server looks',
  'two servers look',
  'the news arrives',
  'the news arrives again',
  'five minutes pass',
  'two hours pass',
  'she is stopped',
  'she may go on',
  'she is deleted',
  'Ann cancels it',
] as const;

type Step = (typeof STEPS)[number];

interface Case {
  readonly plan: 'a routine' | 'a routine every five minutes' | 'a follow-up';
  // The last two: it belongs to the private chat of Ann, who leaves the team, or may only look on from then.
  readonly stoppedBy:
    | 'a pause'
    | 'the ceiling'
    | 'the rest near the ceiling'
    | 'Ann, who left'
    | 'Ann, who looks on';
}

const CASES: readonly Case[] = [
  ...(['a routine', 'a follow-up'] as const).flatMap((plan) =>
    (
      [
        'a pause',
        'the ceiling',
        'the rest near the ceiling',
        'Ann, who left',
      ] as const
    ).map((stoppedBy) => ({
      plan,
      stoppedBy,
    })),
  ),
  { plan: 'a routine every five minutes', stoppedBy: 'a pause' },
  { plan: 'a follow-up', stoppedBy: 'Ann, who looks on' },
];

const isAnns = ({ stoppedBy }: Case): boolean =>
  stoppedBy === 'Ann, who left' || stoppedBy === 'Ann, who looks on';

interface History extends Case {
  readonly steps: readonly Step[];
}

// ---- What must happen. Minutes count from one o'clock. ----

interface Wake {
  readonly turn: number;
  readonly late: boolean;
}

interface Expected {
  readonly now: number;
  readonly stopped: boolean;
  readonly deleted: boolean;
  // Null when it is gone.
  readonly plan: {
    readonly state: 'active' | 'finished';
    readonly due: number | null;
    readonly turns: number;
  } | null;
  // Turns that nobody was told of yet, those that somebody was, and those of them that found her stopped.
  readonly news: readonly Wake[];
  readonly told: readonly Wake[];
  readonly refused: readonly number[];
  readonly wakes: readonly Wake[];
  readonly events: readonly string[];
}

const BEGUN: Expected = {
  now: 0,
  stopped: false,
  deleted: false,
  plan: { state: 'active', due: 0, turns: 0 },
  news: [],
  told: [],
  refused: [],
  wakes: [],
  events: [],
};

// What is private to Ann stays in her chat.
const placeOf = (each: Case): string =>
  isAnns(each) ? 'private:chat_1' : 'main';

const looked = (each: Case, so: Expected): Expected => {
  const { plan: kind } = each;
  const { plan, now } = so;

  if (!plan || plan.due === null || plan.due > now) {
    return so;
  }

  if (so.deleted) {
    return { ...so, plan: null };
  }

  const every = kind === 'a routine' ? 60 : 5;
  // After now, and a quarter of an hour after the turn was due.
  const next = Math.max(
    Math.floor(now / every) * every + every,
    Math.ceil((plan.due + 15) / every) * every,
  );

  if (so.stopped) {
    return {
      ...so,
      plan: { ...plan, due: kind === 'a follow-up' ? now + 1 : next },
    };
  }

  const turns = plan.turns + 1;
  const late = kind === 'a follow-up' && now > 10;

  return {
    ...so,
    plan:
      kind === 'a follow-up'
        ? { state: 'finished', due: null, turns }
        : { state: 'active', due: next, turns },
    news: [...so.news, { turn: turns, late }],
    events: [
      ...so.events,
      `came-due, Look, ${placeOf(each)}, turn ${turns}${late ? ' late' : ''}`,
    ],
  };
};

const heard = (each: Case, so: Expected, wake: Wake): Expected => {
  if (
    so.wakes.some(({ turn }) => turn === wake.turn) ||
    // It has that turn back.
    (each.plan === 'a follow-up' && so.refused.includes(wake.turn))
  ) {
    return so;
  }

  // Whether Ann still acts on the team counts when the turn is taken.
  if (!so.deleted && (!so.stopped || isAnns(each))) {
    return { ...so, wakes: [...so.wakes, wake] };
  }

  const returns =
    each.plan === 'a follow-up' &&
    so.plan?.state === 'finished' &&
    so.plan.turns === wake.turn;

  return {
    ...so,
    refused: [...new Set([...so.refused, wake.turn])],
    ...(returns && {
      plan: { state: 'active', due: so.now + 1, turns: wake.turn },
    }),
  };
};

const mustBecome = (each: Case, so: Expected, step: Step): Expected => {
  switch (step) {
    case 'a server looks':
    case 'two servers look':
      return looked(each, so);
    case 'the news arrives':
      return {
        ...so.news.reduce((next, wake) => heard(each, next, wake), so),
        news: [],
        told: [...so.told, ...so.news],
      };
    case 'the news arrives again':
      return so.told.reduce((next, wake) => heard(each, next, wake), so);
    case 'five minutes pass':
      return { ...so, now: so.now + 5 };
    case 'two hours pass':
      return { ...so, now: so.now + 120 };
    case 'she is stopped':
      return { ...so, stopped: true };
    case 'she may go on':
      return { ...so, stopped: false };
    case 'she is deleted':
      return { ...so, deleted: true };
    case 'Ann cancels it':
      return so.plan?.state === 'active'
        ? {
            ...so,
            plan: null,
            events: [
              ...so.events,
              `cancelled, Look, ${placeOf(each)}, by person ann`,
            ],
          }
        : so;
  }
};

const mustEnd = ({ steps, ...each }: History): Expected =>
  steps.reduce((so, step) => mustBecome(each, so, step), BEGUN);

// Its turn came, and its news found her stopped. What becomes of it takes more steps than four.
const UNTIL_REFUSED = [
  'a server looks',
  'she is stopped',
  'the news arrives',
] as const;

const REFUSED_ONCE: readonly Case[] = [
  { plan: 'a follow-up', stoppedBy: 'a pause' },
  { plan: 'a follow-up', stoppedBy: 'the ceiling' },
  { plan: 'a follow-up', stoppedBy: 'the rest near the ceiling' },
  { plan: 'a routine', stoppedBy: 'a pause' },
];

// ---- What happens ----

const ONE_O_CLOCK = Date.parse('2027-01-04T13:00:00Z');

const cameDue = (event: DomainEvent): event is RoutineCameDue =>
  event.kind === 'routine.came-due';

const SCHEDULES = {
  'a routine': { cron: '0 * * * *' },
  'a routine every five minutes': { cron: '*/5 * * * *' },
  'a follow-up': { at: new Date(ONE_O_CLOCK) },
} as const;

const begun = async ({ plan, stoppedBy }: Case) => {
  const world = new RoutinesOfJuno('2027-01-04T12:59:00Z');
  const { id } = await world.app.plan({
    agentId: JUNO.id,
    place: isAnns({ plan, stoppedBy })
      ? { kind: 'private', chatId: 'chat_1', personId: ANN_ID.value }
      : { kind: 'main' },
    title: 'Look',
    instruction: 'Look at main.',
    schedule: SCHEDULES[plan],
    timezone: null,
    by: { kind: 'agent', runId: RunId.of('run_1') },
  });

  world.after(1);

  return { world, id };
};

const stop = (
  world: RoutinesOfJuno,
  stoppedBy: Case['stoppedBy'],
  stopped: boolean,
): void => {
  switch (stoppedBy) {
    case 'a pause':
      world.agent &&= juno({ paused: stopped });
      break;
    case 'the ceiling':
      world.atCeiling = stopped ? 'yes' : 'no';
      break;
    case 'the rest near the ceiling':
      world.atCeiling = stopped ? 'nearly' : 'no';
      break;
    case 'Ann, who left':
      world.ann = stopped ? 'is gone' : 'acts';
      break;
    case 'Ann, who looks on':
      world.ann = stopped ? 'looks on' : 'acts';
      break;
  }
};

const tell = async (
  server: RoutineTurns,
  news: readonly DomainEvent[],
): Promise<void> => {
  for (const each of news.filter(cameDue)) {
    await server.wake(each);
  }
};

oracleProperty({
  id: 'agent-routine-turns',
  law: {
    statement:
      'Each turn of a routine or follow-up wakes its agent at most once, however many servers look and however often they hear of it. While the agent is stopped, or close to its ceiling, a routine skips its turn, and a follow-up keeps it, says that it is late after ten minutes, and wakes the agent when it may go on. News of a turn that a follow-up got back wakes nobody. A routine makes up for none of the turns it missed: the first look takes one, and the next is the next time it names, at least 15 minutes after the one it took was due. What is cancelled, or belongs to a deleted agent, takes no turn. A wake-up says what the agent must do, and comes in the chat that the routine belongs to: nothing from a private chat reaches the team.',
    authority:
      'Routine.takeTurn: ‘a repeating routine skips it, and a follow-up keeps it until the agent may’. RoutineSchedule.nextDueAt: ‘It skips those missed since, and leaves 15 minutes between two.’ RoutineTurns: ‘Another replica took the turn’, ‘What was planned in a private chat rests while its person has no access to the team.’ The routine spec: ‘makes up for none that it missed’.',
    limits:
      'The 15 minutes count from when the turn was due, so a turn taken late can be followed by the next a minute later, as the routine spec has it. News of a routine that found the agent stopped, and is told again when it may go on, still wakes it, once, for the turn that it skipped; nobody wrote down whether it must. That a routine that is cancelled while its news is on its way still wakes the agent, and that Ann’s leaving counts only when a turn is taken, is what the code does; nobody wrote it down. The stores stand in for the database, and a server looks at one routine.',
  },
  owns: [
    'src/contexts/agents/application/services/routine-turns.service.ts#RoutineTurns.processDue',
    'src/contexts/agents/application/services/routine-turns.service.ts#RoutineTurns.wake',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.takeTurn',
    'src/contexts/agents/domain/value-objects/routine-schedule.vo.ts#RoutineSchedule.nextDueAt',
  ],
  histories: [
    ...CASES.flatMap((each) =>
      upToFourSteps(STEPS, BEGUN, (so, step) => mustBecome(each, so, step)).map(
        (steps): History => ({ ...each, steps }),
      ),
    ),
    ...REFUSED_ONCE.flatMap((each) =>
      upToFourSteps(
        STEPS,
        mustEnd({ ...each, steps: UNTIL_REFUSED }),
        (so, step) => mustBecome(each, so, step),
      ).map((steps): History => ({
        ...each,
        steps: [...UNTIL_REFUSED, ...steps],
      })),
    ),
  ],
  label: ({ plan, stoppedBy, steps }) =>
    `${plan}, stopped by ${stoppedBy}: ${steps.join(', ') || 'nothing happens'}`,
  resolve: (history: History) => history,
  model: (history) => {
    const { plan, wakes, events } = mustEnd(history);

    return {
      plan,
      wakes: wakes.map((wake) => ({
        ...wake,
        place: placeOf(history),
        subject: 'Look',
        instruction: 'Look at main.',
      })),
      events: [`changed, Look, ${placeOf(history)}`, ...events],
    };
  },
  driver: noting(async ({ steps, ...each }, observe) => {
    const { world, id } = await begun(each);
    const [server, other] = [world.server(), world.server()];
    let told = 0;

    for (const step of steps) {
      switch (step) {
        case 'a server looks':
          await server.processDue();
          break;
        case 'two servers look':
          await Promise.all([server.processDue(), other.processDue()]);
          break;
        case 'the news arrives':
          await tell(server, world.routines.told.slice(told));
          told = world.routines.told.length;
          break;
        case 'the news arrives again':
          await tell(other, world.routines.told.slice(0, told));
          break;
        case 'five minutes pass':
          world.after(5);
          break;
        case 'two hours pass':
          world.after(120);
          break;
        case 'she is stopped':
          stop(world, each.stoppedBy, true);
          break;
        case 'she may go on':
          stop(world, each.stoppedBy, false);
          break;
        case 'she is deleted':
          world.agent = null;
          break;
        case 'Ann cancels it':
          await world.app.cancel({
            agentId: JUNO.id,
            routineId: id,
            viewer: ANN_ID,
            by: { kind: 'person', userId: ANN_ID },
          });
          break;
      }
    }

    const row = world.routines.rows.get(id);

    observe(
      'plan',
      row
        ? {
            state: row.state,
            due:
              row.nextDueAt && (row.nextDueAt.getTime() - ONE_O_CLOCK) / 60_000,
            turns: row.turns,
          }
        : null,
    );
    observe(
      'wakes',
      [...world.wakeUps.rows.values()]
        .flatMap(({ causes, place }) =>
          causes.map((cause) => ({ ...cause, place: place.key })),
        )
        .map(({ key, late, place, subject, instruction }) => ({
          turn: Number(key.replace(`routine:${id}:`, '')),
          late,
          place,
          subject,
          instruction,
        })),
    );
    observe('events', toldOf(world.routines.told));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'wakes',
      'each turn wakes her at most once',
      seen(observations, 'wakes'),
      expected.wakes,
    ) ??
    differs(
      'plan',
      'the next turn is the right one',
      seen(observations, 'plan'),
      expected.plan,
    ) ??
    differs(
      'events',
      'each turn is told, and in its own place',
      seen(observations, 'events'),
      expected.events,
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
      name: 'she wakes though nobody looked',
      law: 'each turn wakes her at most once',
      history: { enumerated: 0 },
      corrupt: saying('wakes', [{ turn: 1, late: false }]),
    },
    {
      name: 'it is gone',
      law: 'the next turn is the right one',
      history: { enumerated: 0 },
      corrupt: saying('plan', null),
    },
    {
      name: 'nobody hears of it',
      law: 'each turn is told, and in its own place',
      history: { enumerated: 0 },
      corrupt: saying('events', []),
    },
  ],
});
