import { randomUUID } from 'node:crypto';

import { AdmitWakeUps } from '@agents/application/services/admit-wake-ups.service';
import { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import { AgentWakeUps } from '@agents/application/services/agent-wake-ups.service';
import type { DeclaredRoutines } from '@agents/application/services/declared-routines.service';
import type { ForgetAgents } from '@agents/application/services/forget-agents.service';
import { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import type { RoutineTurns } from '@agents/application/services/routine-turns.service';
import { RunCharges } from '@agents/application/services/run-charges.service';
import type { Charge } from '@agents/domain/aggregates/agent-spend.aggregate';
import { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { RestBegan } from '@agents/domain/events/rest-began.event';
import type { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import { AgentSpendVersionConflictError } from '@agents/domain/exceptions/agent-spend-version-conflict.error';
import { WakeUpVersionConflictError } from '@agents/domain/exceptions/wake-up-version-conflict.error';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { DrizzleAgentSpends } from '@agents/infrastructure/persistence/drizzle/repositories/agent-spend.repository';
import { DrizzleAgents } from '@agents/infrastructure/persistence/drizzle/repositories/agent.repository';
import { DrizzleWakeUps } from '@agents/infrastructure/persistence/drizzle/repositories/wake-up.repository';
import { agentsWorkSubscribers } from '@agents/presentation/events/agents-work.subscribers';
import { CryptoIdGenerator } from '@platform/ids/crypto-id.generator';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import type {
  DomainEventSubscriber,
  OutboxRecord,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { oracleProperty } from '@tanstack/oracles';
import fc from 'fast-check';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { eventually } from './support/eventually';
import { judgedBy, racedPremises } from './support/laws.mjs';

const NOW = new Date('2027-01-04T12:00:00.000Z');

// No price is waited for after three hours.
const LONG_AGO = new Date(NOW.getTime() - 3 * 60 * 60_000);

const ADMIN = { actsOnTeam: true, isAdmin: true, isMember: true };

const clock: ClockPort = { now: () => NOW, sleep: async () => {} };

/** Each names one occurrence, which two servers may hear of at once. */
const OCCURRENCES = [
  { key: 'task-1', place: 'main', person: false },
  { key: 'task-2', place: 'main', person: false },
  { key: 'plan-1', place: 'private', person: false },
  { key: 'tag-1', place: 'main', person: true },
  { key: 'tag-2', place: 'private', person: true },
  { key: 'question-1', place: 'main', person: false },
  { key: 'question-2', place: 'private', person: false },
  { key: 'look-1', place: 'main', person: false },
  { key: 'question-3', place: 'aside', person: false },
  { key: 'question-4', place: 'aside', person: false },
  { key: 'question-5', place: 'aside', person: false },
  { key: 'question-6', place: 'aside', person: false },
] as const;

/** What the summaries cost that are open as the race begins, in cents. Together they pass the ceiling. */
const SUMMARIES = [20, 40, 60, 140] as const;

/** What it may spend: nothing beside the open summaries, two wake-ups more, or as many as come. */
const CEILINGS = [2, 3, 20] as const;

/** Less than what the summaries cost, or have reserved. */
const LOWERED = 1;

/** What the first run of the wake-up in flight costs, and the one that takes its place, in cents. */
const FIRST_COSTS = 90;

const SECOND_COSTS = 70;

/** Where the questions of tasks are in the list. */
const QUESTIONS = [5, 6] as const;

type Action =
  | { readonly kind: 'wake'; readonly occurrence: number }
  /** A question wakes it, and is closed at once. */
  | { readonly kind: 'ask and close'; readonly question: 0 | 1 }
  | { readonly kind: 'settle'; readonly summary: number }
  | { readonly kind: 'summarize'; readonly summary: number }
  | { readonly kind: 'give up'; readonly summary: number }
  | { readonly kind: 'overtake' }
  | { readonly kind: 'settle first' }
  | { readonly kind: 'end' };

const action: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('wake' as const),
      occurrence: fc.integer({ min: 0, max: OCCURRENCES.length - 1 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('ask and close' as const),
      question: fc.constantFrom(0 as const, 1 as const),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('settle' as const),
      summary: fc.integer({ min: 0, max: SUMMARIES.length - 1 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('summarize' as const),
      summary: fc.integer({ min: 0, max: SUMMARIES.length - 1 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('give up' as const),
      summary: fc.integer({ min: 0, max: SUMMARIES.length - 1 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constantFrom(
        'overtake' as const,
        'settle first' as const,
        'end' as const,
      ),
    }),
  },
);

interface History {
  readonly ceiling: (typeof CEILINGS)[number];
  /** Whether a wake-up works as the race begins. */
  readonly works: boolean;
  /** Whether one waits behind that one with a reservation of its own, as after a person went first, and the ceiling fell since. */
  readonly heldBack: boolean;
  /** Whether the wait for the prices of the summaries was given up before. */
  readonly givenUp: boolean;
  readonly race: readonly Action[];
}

const histories: fc.Arbitrary<History> = fc.record({
  ceiling: fc.constantFrom(...CEILINGS),
  works: fc.boolean(),
  heldBack: fc.boolean(),
  givenUp: fc.boolean(),
  race: fc.array(action, { minLength: 2, maxLength: 7 }),
});

let database: TestDatabase;

beforeAll(async () => {
  database = await openDatabase('agent_wake_up_races');
}, 60_000);

afterAll(async () => {
  await database.close();
});

interface Server {
  readonly context: DrizzleContext;
  readonly port: AgentWakeUps;
  readonly charges: RunCharges;
  readonly subscribers: readonly DomainEventSubscriber[];
  readonly agents: DrizzleAgents;
  readonly wakeUps: DrizzleWakeUps;
  readonly spends: DrizzleAgentSpends;
}

const serverOf = (tell: (events: readonly DomainEvent[]) => void): Server => {
  const context = new DrizzleContext(database.db);
  // What a transaction tells is heard once it is stored, as from the outbox.
  const events: DomainEventDispatcher = {
    dispatch: async (all) => {
      context.afterCommit(() => tell(all));
    },
  };
  const agents = new DrizzleAgents(context, events);
  const wakeUps = new DrizzleWakeUps(context, events);
  const spends = new DrizzleAgentSpends(context, events);
  const ceiling = new AgentCeiling(agents, spends, clock);
  // Every run in this file has begun, and ended long ago.
  const runs: RunFactsPort = {
    of: async (ids) =>
      ids.map((runId) =>
        partial<RunFacts>({
          runId,
          started: true,
          ended: true,
          endedAt: LONG_AGO,
        }),
      ),
  };
  const charges = new RunCharges(agents, spends, wakeUps, runs, context, clock);

  return {
    context,
    agents,
    wakeUps,
    spends,
    charges,
    port: new AgentWakeUps(
      new RequestWakeUps(
        agents,
        ceiling,
        wakeUps,
        new CryptoIdGenerator(),
        context,
        clock,
      ),
      agents,
      wakeUps,
      charges,
      context,
      clock,
    ),
    subscribers: agentsWorkSubscribers(
      new AdmitWakeUps(agents, spends, wakeUps, context, clock),
      ceiling,
      charges,
      partial<DeclaredRoutines>({ follow: async () => {} }),
      partial<RoutineTurns>({
        count: async () => {},
        lapse: async () => {},
        lose: async () => {},
        loseConversation: async () => {},
      }),
      partial<ForgetAgents>({}),
    ),
  };
};

const lostARace = (error: unknown): boolean =>
  error instanceof WakeUpVersionConflictError ||
  error instanceof AgentSpendVersionConflictError;

// The outbox delivers again what failed. Lost: hears of each race over a wake-up that it lost.
const untilDone = async <Result,>(
  work: () => Promise<Result>,
  lost: () => void = () => {},
): Promise<Result> => {
  for (let left = 20; ; left -= 1) {
    try {
      return await work();
    } catch (error) {
      if (!lostARace(error) || left === 0) {
        throw error;
      }

      if (error instanceof WakeUpVersionConflictError) {
        lost();
      }
    }
  }
};

const junoOf = (tag: string, ceiling = 2): Agent => {
  const workspaceId = WorkspaceId.of(`ws_${tag}`);
  const made = { at: NOW, by: ChangeActor.spotlight(workspaceId) };

  return Agent.add({
    ...made,
    id: AgentId.of(`agent_${tag}`),
    workspaceId,
    teamId: TeamId.of(`team_${tag}`),
    name: AgentName.of('Juno'),
    role: AgentRole.of(''),
    look: null,
    harnesses: [],
    roster: AgentRoster.of([]),
    standing: ADMIN,
  }).change({ monthlyCeiling: MonthlyCeiling.of(ceiling) }, ADMIN, made);
};

interface Outcome {
  readonly history: History;
  readonly wakeUps: readonly WakeUp[];
  readonly charges: readonly Charge[];
  readonly answers: ReadonlyMap<string, readonly string[]>;
  readonly told: readonly DomainEvent[];
  /** How often a server asked for a wake-up, or let one go, and another one had changed it meanwhile. */
  readonly conflicts: number;
  readonly isOvertaken: boolean;
  readonly isLowered: boolean;
  readonly runs: { readonly summaries: readonly string[] };
}

const raced = async (history: History): Promise<Outcome> => {
  const tag = randomUUID();
  const agentId = AgentId.of(`agent_${tag}`);
  const workspaceId = WorkspaceId.of(`ws_${tag}`);
  const made = { at: NOW, by: ChangeActor.spotlight(workspaceId) };
  const told: DomainEvent[] = [];
  const due: DomainEvent[] = [];
  const tell = (events: readonly DomainEvent[]): void => {
    told.push(...events);
    due.push(...events);
  };
  const servers = [serverOf(tell), serverOf(tell)];
  const [one] = servers;
  const summaries = SUMMARIES.map((_, at) => `run_${tag}_${at}`);
  const answers = new Map<string, string[]>();
  let conflicts = 0;
  const lost = (): void => {
    conflicts += 1;
  };

  const wakes = async (
    server: Server,
    { key, place, person }: (typeof OCCURRENCES)[number] | typeof FIRST,
  ): Promise<void> => {
    const answer = await untilDone(
      () =>
        server.port.request({
          agentId,
          place:
            place === 'main'
              ? { kind: 'main' }
              : place === 'aside'
                ? { kind: 'question', question: key }
                : {
                    kind: 'private',
                    chatId: `chat_${tag}`,
                    personId: 'user_1',
                  },
          cause: {
            kind: person
              ? 'task-tagged'
              : key.startsWith('question')
                ? 'task-asked'
                : key.startsWith('look')
                  ? 'team-task-ended'
                  : 'task-ended',
            key,
            subject: key,
            instruction: null,
          },
        }),
      lost,
    );

    answers.set(key, [
      ...(answers.get(key) ?? []),
      answer === 'waiting' ? answer : 'refused',
    ]);
  };

  // Both servers deliver each event at the same time, as after a lease that ran out.
  const comesToRest = async (): Promise<void> => {
    while (due.length > 0) {
      const events = due.splice(0);

      await Promise.all(
        events.flatMap((event) =>
          servers.flatMap(({ context, subscribers }) =>
            subscribers
              .filter((each) => each.kinds.includes(event.kind))
              .map((each) =>
                untilDone(
                  () =>
                    each.callsOut
                      ? each.handle(event, partial<OutboxRecord>({}))
                      : context.inTransaction(() =>
                          each.handle(event, partial<OutboxRecord>({})),
                        ),
                  lost,
                ),
              ),
          ),
        ),
      );
    }
  };

  const givesUp = (server: Server, key: string): Promise<void> =>
    untilDone(() => server.charges.settleForgotten({ key, at: NOW }));

  const pays = (server: Server, runId: string, cents: number): Promise<void> =>
    untilDone(() =>
      server.charges.settle(
        RunId.of(runId),
        RunPrice.of(
          { amount: cents / 100, currency: 'USD' },
          { calls: 0, cost: null },
        ),
      ),
    );

  let firstId = '';
  let isLowered = false;
  const overtakers = new Set<string>();

  // As after a run that lost its runner and was cancelled in the queue for a person.
  const overtakes = async (server: Server): Promise<void> => {
    if (history.works) {
      const answer = await untilDone(() =>
        server.port.start(firstId, RunId.of(`run_${tag}_second`)),
      );

      if (answer === 'started') {
        overtakers.add(`run_${tag}_second`);
      }
    }
  };

  const performed = async (server: Server, each: Action): Promise<void> => {
    switch (each.kind) {
      case 'wake':
        return wakes(server, OCCURRENCES[each.occurrence]);
      case 'ask and close': {
        const asked = OCCURRENCES[QUESTIONS[each.question]];

        await wakes(server, asked);

        return untilDone(
          () => server.port.questionClosed({ agentId, key: asked.key }),
          lost,
        );
      }
      case 'settle':
        return pays(server, summaries[each.summary], SUMMARIES[each.summary]);
      case 'summarize':
        return untilDone(() =>
          server.charges.charge({
            agentId,
            runId: RunId.of(summaries[each.summary]),
          }),
        );
      case 'give up':
        return givesUp(server, summaries[each.summary]);
      case 'overtake':
        return overtakes(server);
      case 'settle first':
        return history.works
          ? pays(server, `run_${tag}_first`, FIRST_COSTS)
          : undefined;
      case 'end':
        return untilDone(() =>
          server.port.ended(RunId.of(`run_${tag}_first`), 'spoke'),
        );
    }
  };

  await one.agents.save(junoOf(tag, history.ceiling));

  if (history.works) {
    await wakes(one, FIRST);
    await comesToRest();

    const first = firstOf(await one.wakeUps.inFlightOf(agentId));

    if (!first) {
      throw new Error('The first wake-up did not go.');
    }

    firstId = first.id.value;
    await one.port.start(firstId, RunId.of(`run_${tag}_first`));
  }

  for (const runId of summaries) {
    await one.charges.charge({ agentId, runId: RunId.of(runId) });

    if (history.givenUp) {
      await givesUp(one, runId);
    }
  }

  if (history.works && history.heldBack) {
    await wakes(one, OCCURRENCES[0]);
    await comesToRest();

    const month = SpendingMonth.at(NOW);
    const waiting = firstOf(await one.wakeUps.waitingOf(agentId));
    const spend = await one.spends.of(agentId, month);
    const agent = await one.agents.withId(agentId);

    // A ceiling that is reached already refuses it at once.
    if (waiting && spend && agent) {
      await one.spends.save(spend.reserve(waiting.id.value, NOW));
      await one.agents.save(
        agent.change(
          { monthlyCeiling: MonthlyCeiling.of(LOWERED) },
          ADMIN,
          made,
        ),
      );
      await comesToRest();
      isLowered = true;
    }
  }

  await Promise.all(
    history.race.map(async (each, at) => {
      await performed(servers[at % 2], each);
      // What follows from it races with what the others still do.
      await comesToRest();
    }),
  );
  await comesToRest();

  for (const runId of overtakers) {
    await pays(one, runId, SECOND_COSTS);
    await comesToRest();
  }

  return {
    history,
    wakeUps: await one.wakeUps.someOf(agentId, 100),
    charges: (await one.spends.allOf(agentId)).flatMap((each) => each.charges),
    answers,
    told,
    conflicts,
    isOvertaken: overtakers.size > 0,
    isLowered,
    runs: { summaries },
  };
};

const FIRST = { key: 'first', place: 'main', person: false } as const;

const inFlight = ({ wakeUps }: Outcome): readonly WakeUp[] =>
  wakeUps.filter(
    (each) => each.state === 'admitted' || each.state === 'started',
  );

const holding = (outcome: Outcome, key: string): readonly WakeUp[] =>
  outcome.wakeUps.filter((each) =>
    each.causes.some((cause) => cause.key === key),
  );

const closedIn = ({ history }: Outcome): ReadonlySet<string> =>
  new Set(
    history.race.flatMap((each) =>
      each.kind === 'ask and close'
        ? [OCCURRENCES[QUESTIONS[each.question]].key]
        : [],
    ),
  );

const ENDS = [
  'wake-up.ended',
  'wake-up.lapsed',
  'wake-up.refused',
  'wake-up.cancelled',
];

// What was told of this one, of these kinds.
const toldOf = (
  { told }: Outcome,
  wakeUp: WakeUp,
  kinds: readonly string[],
): readonly WakeUpAdmitted[] =>
  told
    .filter((each) => kinds.includes(each.kind))
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    .map((each) => each as WakeUpAdmitted)
    .filter((each) => each.wakeUpId.equals(wakeUp.id));

// But for the questions that were closed: those can leave it after it went.
const keysOf = (
  { causes }: Pick<WakeUp, 'causes'>,
  closed: ReadonlySet<string>,
): string =>
  causes
    .map((each) => each.key)
    .filter((key) => !closed.has(key))
    .sort()
    .join();

const summariesOf = (
  { history }: Outcome,
  kind: 'settle' | 'give up',
): ReadonlySet<number> =>
  new Set(
    history.race.flatMap((each) => (each.kind === kind ? [each.summary] : [])),
  );

/** In cents. An estimate that came first stays when the price is lower. Null: its price is still waited for. */
const mayCost = (outcome: Outcome, at: number): readonly number[] | null => {
  const isGivenUp =
    outcome.history.givenUp || summariesOf(outcome, 'give up').has(at);

  return summariesOf(outcome, 'settle').has(at)
    ? [SUMMARIES[at], ...(isGivenUp && SUMMARIES[at] < 50 ? [50] : [])]
    : isGivenUp
      ? [50]
      : null;
};

/** Its reservation came before the ceiling fell. A person who joined it since is answered all the same. */
const heldBackIn = (outcome: Outcome): WakeUp | null =>
  outcome.isLowered
    ? (holding(outcome, OCCURRENCES[0].key).find((each) => !each.isAnswer) ??
      null)
    : null;

const ceilingOf = ({ history, isLowered }: Outcome): number =>
  isLowered ? LOWERED : history.ceiling;

/** In cents. A fifth is kept for questions of tasks, and $0.50 at least. */
const roomOf = (dollars: number, isAsked: boolean): number =>
  isAsked ? dollars * 100 : dollars * 100 - Math.max(dollars * 20, 50);

const spentOf = ({ charges }: Outcome): number =>
  Math.round(
    charges
      .filter((each) => each.state === 'settled')
      .reduce((sum, each) => sum + each.dollars * 100, 0),
  );

const TWO_WAKE = {
  name: 'two servers wake it for one task, and for a person',
  history: {
    ceiling: 2,
    works: false,
    heldBack: false,
    givenUp: false,
    race: [
      { kind: 'wake', occurrence: 0 },
      { kind: 'wake', occurrence: 0 },
      { kind: 'wake', occurrence: 4 },
    ],
  },
} as const;

const ALL_SETTLE = {
  name: 'all prices come at once',
  history: {
    ceiling: 2,
    works: false,
    heldBack: false,
    givenUp: false,
    race: [0, 1, 2, 3, 0, 1].map((summary) => ({
      kind: 'settle' as const,
      summary,
    })),
  },
} as const;

const FULL = {
  name: 'one waits for the prices of open runs, and they leave no room',
  history: {
    ceiling: 2,
    works: false,
    heldBack: false,
    givenUp: false,
    race: [
      { kind: 'wake', occurrence: 0 },
      { kind: 'settle', summary: 3 },
      { kind: 'settle', summary: 2 },
    ],
  },
} as const;

const NEARLY = {
  name: 'prices leave room for a question, and for nothing else',
  history: {
    ceiling: 2,
    works: false,
    heldBack: false,
    givenUp: false,
    race: [
      { kind: 'settle', summary: 0 },
      { kind: 'settle', summary: 1 },
      { kind: 'settle', summary: 2 },
      { kind: 'wake', occurrence: 0 },
      { kind: 'wake', occurrence: 5 },
    ],
  },
} as const;

const ALL_LATE = {
  name: 'all prices come after they were given up',
  history: { ...ALL_SETTLE.history, givenUp: true },
} as const;

const FULL_MEANWHILE = {
  name: 'it reaches the ceiling while one waits behind another',
  history: {
    ceiling: 2,
    works: true,
    heldBack: false,
    givenUp: false,
    race: [
      { kind: 'wake', occurrence: 0 },
      ...[3, 2, 1, 0].map((summary) => ({ kind: 'settle' as const, summary })),
      { kind: 'end' },
    ],
  },
} as const;

const JOINED_AS_IT_GOES = {
  name: 'a person and two tasks wake it at once, in one place',
  history: {
    ceiling: 2,
    works: false,
    heldBack: false,
    givenUp: false,
    race: [3, 0, 1].map((occurrence) => ({
      kind: 'wake' as const,
      occurrence,
    })),
  },
} as const;

const TWO_END = {
  name: 'two servers hear at once that its run ended',
  history: {
    ceiling: 2,
    works: true,
    heldBack: false,
    givenUp: false,
    race: [{ kind: 'end' }, { kind: 'end' }, { kind: 'end' }, { kind: 'end' }],
  },
} as const;

const OVERTAKEN_AS_PAID = {
  name: 'the price of a run comes while another takes its place',
  history: {
    ceiling: 2,
    works: true,
    heldBack: false,
    givenUp: false,
    race: [{ kind: 'overtake' }, { kind: 'settle first' }],
  },
} as const;

const HELD_BACK = {
  name: 'the ceiling fell since it had its reservation, and two servers look',
  history: {
    ceiling: 2,
    works: true,
    heldBack: true,
    givenUp: false,
    race: [{ kind: 'end' }, { kind: 'end' }, { kind: 'settle', summary: 0 }],
  },
} as const;

const CLOSED = {
  name: 'questions are closed while other tasks join their wake-up',
  history: {
    ceiling: 2,
    works: true,
    heldBack: false,
    givenUp: false,
    race: [
      { kind: 'ask and close', question: 0 },
      { kind: 'ask and close', question: 0 },
      { kind: 'wake', occurrence: 0 },
      { kind: 'ask and close', question: 0 },
      { kind: 'wake', occurrence: 1 },
      { kind: 'ask and close', question: 0 },
      { kind: 'ask and close', question: 1 },
    ],
  },
} as const;

/** What became of the wake-ups that a closed question took with it. */
const goneIn = ({ told, wakeUps }: Outcome): readonly WakeUpCancelled[] =>
  told
    .filter((each) => each instanceof WakeUpCancelled)
    .filter((each) => !wakeUps.some(({ id }) => id.equals(each.wakeUpId)));

const FOUR_QUESTIONS = {
  name: 'four questions, a person and two tasks wake it at once',
  history: {
    ceiling: 20,
    works: false,
    heldBack: false,
    givenUp: false,
    race: [8, 9, 10, 11, 4, 0, 1].map((occurrence) => ({
      kind: 'wake' as const,
      occurrence,
    })),
  },
} as const;

const ROOM_FOR_TWO = {
  name: 'four questions wake it at once, and there is room for two',
  history: {
    ...FOUR_QUESTIONS.history,
    ceiling: 3,
    race: [8, 9, 10, 11].map((occurrence) => ({
      kind: 'wake' as const,
      occurrence,
    })),
  },
} as const;

const isAsked = ({ causes }: WakeUp): boolean =>
  causes.some((cause) => cause.kind === 'task-asked');

const placeOf = ({ place }: WakeUp): string => place.key;

/** Three questions go at once, and one other beside them. One that a person waits for too can be either. */
const canGoBeside = (all: readonly WakeUp[], one: WakeUp): boolean => {
  const together = [...all, one];
  const others = together.filter((each) => !isAsked(each)).length;
  const questions = together.filter(
    (each) => isAsked(each) && !each.isAnswer,
  ).length;

  return (
    !all.some((each) => placeOf(each) === placeOf(one)) &&
    others <= 1 &&
    questions <= 3 &&
    together.length <= 4
  );
};

const goTogether = (all: readonly WakeUp[]): boolean =>
  all.every((each, at) => canGoBeside(all.slice(0, at), each));

const PREMISES = racedPremises<Outcome>({
  'a question that is closed takes its wake-up with it': (outcome) =>
    goneIn(outcome).length > 0,
  'a question that is closed is gone, and other work still waits': (outcome) =>
    [...closedIn(outcome)].some((key) => holding(outcome, key).length === 0) &&
    outcome.wakeUps.some((each) => each.state === 'waiting'),
  'two servers wake it at once': ({ history }) =>
    history.race.filter((each) => each.kind === 'wake').length > 1,
  'causes join': ({ wakeUps }) =>
    wakeUps.some((each) => each.causes.length > 1),
  'the ceiling fell since one had its reservation, and nothing else goes': (
    outcome,
  ) => heldBackIn(outcome) !== null && inFlight(outcome).length === 0,
  'another run takes the place of the first': ({ isOvertaken }) => isOvertaken,
  'three questions go at once, and one other beside them': (outcome) =>
    inFlight(outcome).length === 4,
  'open ones leave no room for one that waits': (outcome) =>
    inFlight(outcome).length === 2 &&
    outcome.wakeUps.some(
      (each) =>
        each.state === 'waiting' && canGoBeside(inFlight(outcome), each),
    ),
  'one is refused': ({ wakeUps }) =>
    wakeUps.some((each) => each.state === 'refused'),
  'one waits behind another': (outcome) =>
    inFlight(outcome).length > 0 &&
    outcome.wakeUps.some((each) => each.state === 'waiting'),
  'a price comes after it was given up': ({ history }) =>
    history.givenUp && history.race.some((each) => each.kind === 'settle'),
  'its own work rests': ({ told }) =>
    told.some((each) => each.kind === 'agent-spend.rest-began'),
  'the ceiling is reached': ({ told }) =>
    told.some((each) => each.kind === 'agent-spend.ceiling-reached'),
});

oracleProperty({
  id: 'agent-wake-up-races',
  law: {
    statement:
      'While two servers wake an agent, close its questions, let its wake-ups go, end one, start another run for it, settle prices and give up on them at the same moment, and deliver each event twice, three questions of tasks at most are in flight, one other beside them, and one in each place. What is reserved for all of them fits under the ceiling. Each goes once at most and with all that it was woken for, and its end is told once. Each occurrence that was taken is held by one wake-up, unless it was a question that was closed since, and a wake-up that was only for that one is gone with its reservation. None waits while nothing holds it back. One that had its $0.50 reserved before its ceiling fell goes only when they still fit. Each run is charged once and at its price, also when the price comes after $0.50 was charged in its place, and the team hears once that the ceiling is reached, and once that the own work of the agent rests near it.',
    authority:
      "The glossary of CONTRIBUTING.md on wake-up, wake-up cause and agent charge. The wake-up repository: 'Until the transaction ends, no other wake-up of the agent is requested or admitted.' CeilingReached and RestBegan: 'Told once for each ceiling.'",
    limits:
      'One agent with a ceiling of $2, $3 or $20 and four summaries, two to seven actions on two servers of one process. What follows from an action races with the other actions. Two servers may both end the same wake-up, and then the second one does it again. Postgres decides who comes first, so a history covers one order per run. A delivery that loses a race is delivered again, as the outbox does it. That a server refuses one just as another reserves for it is forced in a test of its own below.',
  },
  owns: [
    'src/contexts/agents/application/services/admit-wake-ups.service.ts#AdmitWakeUps.next',
    'src/contexts/agents/application/services/request-wake-ups.service.ts#RequestWakeUps.request',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.settle',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.overtake',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.settleForgotten',
    'src/contexts/agents/application/services/agent-wake-ups.service.ts#AgentWakeUps.start',
    'src/contexts/agents/application/services/agent-wake-ups.service.ts#AgentWakeUps.questionClosed',
    'src/contexts/agents/infrastructure/persistence/drizzle/repositories/wake-up.repository.ts#DrizzleWakeUps.save',
    'src/contexts/agents/infrastructure/persistence/drizzle/repositories/agent-spend.repository.ts#DrizzleAgentSpends.save',
  ],
  histories: {
    arbitrary: histories,
    runs: 80,
    fixedSeeds: [],
    fixed: [
      TWO_WAKE,
      ALL_SETTLE,
      NEARLY,
      FULL,
      JOINED_AS_IT_GOES,
      TWO_END,
      ALL_LATE,
      FULL_MEANWHILE,
      OVERTAKEN_AS_PAID,
      HELD_BACK,
      CLOSED,
      FOUR_QUESTIONS,
      ROOM_FOR_TWO,
    ],
  },
  timeout: 180_000,
  ...judgedBy<History, Outcome>(PREMISES.counted(raced), [
    {
      law: 'three questions and one other at most are in flight, and one in each place',
      holds: (outcome) => goTogether(inFlight(outcome)),
      broken: {
        history: { fixed: TWO_WAKE.name },
        shows: (outcome) => ({
          ...outcome,
          wakeUps: [...inFlight(outcome), ...inFlight(outcome)],
        }),
      },
    },
    {
      law: 'what is reserved for all in flight fits under the ceiling',
      holds: (outcome) => {
        const { history, charges, wakeUps } = outcome;
        const mayPass =
          history.works ||
          // These cost more than what was reserved for them.
          [2, 3].some((at) => summariesOf(outcome, 'settle').has(at)) ||
          // Nothing holds back what a person asked for.
          wakeUps.some((each) => each.isAnswer && each.isCharged);

        return (
          mayPass ||
          Math.round(
            charges.reduce((sum, { dollars }) => sum + dollars, 0) * 100,
          ) <=
            history.ceiling * 100
        );
      },
      broken: {
        history: { fixed: ROOM_FOR_TWO.name },
        shows: (outcome) => ({
          ...outcome,
          charges: [...outcome.charges, ...outcome.charges],
        }),
      },
    },
    {
      law: 'each occurrence that was taken is held by one wake-up, and no other is',
      holds: (outcome) =>
        [...outcome.answers].every(([key, answers]) => {
          const held = holding(outcome, key);

          return (
            held.length <= 1 &&
            (held.length === 1 ||
              closedIn(outcome).has(key) ||
              answers.every((each) => each === 'refused'))
          );
        }),
      broken: {
        history: { fixed: TWO_WAKE.name },
        shows: (outcome) => ({ ...outcome, wakeUps: [] }),
      },
    },
    {
      law: 'each goes once at most, with all that it was woken for, and its end is told once',
      holds: (outcome) =>
        outcome.wakeUps.every((each) => {
          const went = toldOf(outcome, each, ['wake-up.admitted']);
          const ends = toldOf(outcome, each, ENDS);
          const isWaiting = each.state === 'waiting';

          return (
            went.length === (isWaiting || each.state === 'refused' ? 0 : 1) &&
            ends.length === (each.isClosed ? 1 : 0) &&
            [...went, ...ends].every(
              (told) =>
                keysOf(told, closedIn(outcome)) ===
                keysOf(each, closedIn(outcome)),
            )
          );
        }),
      broken: {
        history: { fixed: TWO_WAKE.name },
        shows: (outcome) => ({
          ...outcome,
          told: [...outcome.told, ...outcome.told],
        }),
      },
    },
    {
      law: 'one that a closed question took with it told of its end once, and has nothing reserved',
      holds: (outcome) => {
        const gone = goneIn(outcome).map((each) => each.wakeUpId.value);

        return (
          new Set(gone).size === gone.length &&
          goneIn(outcome).every((each) => each.because === 'question-closed') &&
          outcome.charges.every((each) => !gone.includes(each.key))
        );
      },
      broken: {
        history: { fixed: CLOSED.name },
        shows: (outcome) => ({
          ...outcome,
          wakeUps: [],
          told: [
            ...outcome.told,
            ...outcome.wakeUps.map(
              (each) =>
                new WakeUpCancelled(
                  each.id,
                  each.agent,
                  each.place,
                  each.causes,
                  'conversation-gone',
                  NOW,
                ),
            ),
          ],
        }),
      },
    },
    {
      law: 'nobody changes a wake-up while another server asks for one or lets one go',
      holds: ({ conflicts }) => conflicts === 0,
      broken: {
        history: { fixed: TWO_WAKE.name },
        shows: (outcome) => ({ ...outcome, conflicts: 1 }),
      },
    },
    {
      law: 'a person is never refused',
      holds: (outcome) =>
        [...outcome.answers].every(
          ([key, answers]) =>
            !key.startsWith('tag-') || !answers.includes('refused'),
        ) &&
        outcome.wakeUps.every(
          (each) => each.state !== 'refused' || !each.isAnswer,
        ),
      broken: {
        history: { fixed: TWO_WAKE.name },
        shows: (outcome) => ({
          ...outcome,
          answers: new Map([['tag-2', ['refused']]]),
        }),
      },
    },
    {
      law: 'none waits that may go beside those in flight, but for the price of an open run',
      holds: (outcome) =>
        outcome.wakeUps.every(
          (each) =>
            each.state !== 'waiting' ||
            !canGoBeside(inFlight(outcome), each) ||
            // It goes before in the same place.
            (each.isLookBack &&
              outcome.wakeUps.some(
                (other) =>
                  other.state === 'waiting' &&
                  !other.isLookBack &&
                  placeOf(other) === placeOf(each),
              )) ||
            (!each.isAnswer &&
              outcome.charges.some((charge) => charge.state === 'reserved') &&
              Math.round(
                outcome.charges.reduce(
                  (sum, { dollars }) => sum + dollars * 100,
                  0,
                ),
              ) +
                50 >
                roomOf(ceilingOf(outcome), isAsked(each))),
        ),
      broken: {
        history: { fixed: TWO_WAKE.name },
        shows: (outcome) => ({
          ...outcome,
          wakeUps: outcome.wakeUps.filter((each) => each.state === 'waiting'),
          charges: [],
        }),
      },
    },
    {
      law: 'each run is charged once, and at its price',
      holds: (outcome) => {
        const { summaries } = outcome.runs;
        const keys = outcome.charges.map((each) => each.key);

        return (
          new Set(keys).size === keys.length &&
          summaries.every((run, at) => {
            const charge = outcome.charges.find((each) => each.key === run);

            const may = mayCost(outcome, at);

            return may
              ? charge?.state === 'settled' &&
                  may.includes(Math.round(charge.dollars * 100))
              : charge?.state === 'reserved';
          })
        );
      },
      broken: {
        history: { fixed: ALL_SETTLE.name },
        shows: (outcome) => ({
          ...outcome,
          charges: outcome.charges.slice(1),
        }),
      },
    },
    {
      law: 'one that had its reservation goes only when it still fits, and keeps none without that',
      holds: (outcome) => {
        const heldBack = heldBackIn(outcome);

        return (
          !heldBack ||
          (heldBack.state === 'waiting' && inFlight(outcome).length > 0) ||
          (['waiting', 'refused'].includes(heldBack.state) &&
            outcome.charges.every((each) => each.key !== heldBack.id.value))
        );
      },
      broken: {
        history: { fixed: HELD_BACK.name },
        shows: (outcome) => ({
          ...outcome,
          wakeUps: outcome.wakeUps.filter(
            (each) => !inFlight(outcome).includes(each),
          ),
          charges: outcome.wakeUps.map((each) => ({
            key: each.id.value,
            dollars: 0.5,
            state: 'reserved' as const,
            estimated: true,
            at: NOW,
          })),
        }),
      },
    },
    {
      law: 'the first run and the one that took its place are both charged, each at its price',
      holds: (outcome) => {
        const { history, isOvertaken, runs, wakeUps } = outcome;
        const others = new Set([
          ...runs.summaries,
          ...wakeUps
            .filter((each) => !holding(outcome, 'first').includes(each))
            .map((each) => each.id.value),
        ]);
        const its = outcome.charges
          .filter((each) => !others.has(each.key))
          .map(({ state, dollars }) =>
            state === 'reserved' ? state : String(Math.round(dollars * 100)),
          );
        const isPaid = history.race.some(
          (each) => each.kind === 'settle first',
        );

        return (
          its.sort().join() ===
          (history.works
            ? [
                isPaid ? String(FIRST_COSTS) : 'reserved',
                ...(isOvertaken ? [String(SECOND_COSTS)] : []),
              ]
                .sort()
                .join()
            : '')
        );
      },
      broken: {
        history: { fixed: OVERTAKEN_AS_PAID.name },
        shows: (outcome) => ({ ...outcome, charges: [] }),
      },
    },
    {
      law: 'the team hears that the ceiling is reached when it is, and once',
      holds: (outcome) =>
        outcome.told.filter(
          (each) => each.kind === 'agent-spend.ceiling-reached',
        ).length ===
        (outcome.history.givenUp || !outcome.isLowered
          ? Number(spentOf(outcome) + 50 > outcome.history.ceiling * 100)
          : 0) +
          (outcome.isLowered
            ? Number(spentOf(outcome) + 50 > LOWERED * 100)
            : 0),
      broken: {
        history: { fixed: ALL_SETTLE.name },
        shows: (outcome) => ({
          ...outcome,
          told: [...outcome.told, ...outcome.told],
        }),
      },
    },
    {
      law: 'the team hears once at most for each ceiling that its own work rests, and always when it does',
      holds: (outcome) => {
        const near = outcome.told
          .filter((each) => each.kind === 'agent-spend.rest-began')
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          .map((each) => (each as RestBegan).ceiling);
        const ceiling = ceilingOf(outcome);
        const next = spentOf(outcome) + 50;

        return (
          new Set(near).size === near.length &&
          (next <= roomOf(ceiling, false) ||
            next > roomOf(ceiling, true) ||
            near.includes(ceiling))
        );
      },
      broken: {
        history: { fixed: NEARLY.name },
        shows: (outcome) => ({ ...outcome, told: [] }),
      },
    },
  ]),
});

it('comes to each premise of its laws', () => {
  expect(PREMISES.neverMet()).toEqual([]);
});

const waitsForALock = async (): Promise<boolean> => {
  const { rows } = await database.db.execute(
    `select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`,
  );

  return rows.length > 0;
};

// The other server refuses the wake-up at the one moment that matters: after this one saw that it waits, and before it
// stores the reservation. It either gets through, or stands in line behind the lock, so nothing here goes by time.
it('reserves nothing for good for one that another server refuses as it reserves', async () => {
  const tag = randomUUID();
  const agentId = AgentId.of(`agent_${tag}`);
  const told: DomainEvent[] = [];
  const tell = (events: readonly DomainEvent[]): void => {
    told.push(...events);
  };
  const [one, other] = [serverOf(tell), serverOf(tell)];
  const hears = async (server: Server, event: DomainEvent): Promise<void> => {
    for (const each of server.subscribers) {
      if (each.kinds.includes(event.kind)) {
        const handles = () => each.handle(event, partial<OutboxRecord>({}));

        await untilDone(() =>
          each.callsOut ? handles() : server.context.inTransaction(handles),
        );
      }
    }
  };

  await other.agents.save(junoOf(tag));
  await other.port.request({
    agentId,
    place: { kind: 'main' },
    cause: { kind: 'task-ended', key: tag, subject: tag, instruction: null },
  });

  const requested = present(
    told.find((each) => each.kind === 'wake-up.requested'),
  );
  const withId = one.agents.withId.bind(one.agents);
  const save = one.spends.save.bind(one.spends);
  let isPaused = false;
  let isThrough = false;
  const refusing: Promise<void>[] = [];

  one.agents.withId = async (id) => {
    const asItWas = await withId(id);

    if (!isPaused) {
      isPaused = true;
      await other.agents.save(
        present(await other.agents.withId(id)).pause(ADMIN, {
          at: NOW,
          by: ChangeActor.spotlight(WorkspaceId.of(`ws_${tag}`)),
        }),
      );
    }

    return asItWas;
  };

  const refuses = async (): Promise<void> => {
    await hears(other, requested);
    await hears(
      other,
      present(told.find((each) => each.kind === 'wake-up.refused')),
    );
    isThrough = true;
  };

  one.spends.save = async (spend) => {
    if (refusing.length === 0) {
      refusing.push(refuses());
      await eventually(async () => isThrough || (await waitsForALock()));
    }

    await save(spend);
  };

  await hears(one, requested);
  await Promise.all(refusing);

  const [wakeUp] = await one.wakeUps.someOf(agentId, 2);
  const spends = await one.spends.allOf(agentId);

  expect(isThrough).toBe(true);
  expect(wakeUp.state).toBe('refused');
  expect(spends.flatMap((each) => each.charges)).toEqual([]);
});
