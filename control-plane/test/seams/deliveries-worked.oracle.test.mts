// Two webhook deliveries while several servers read them, fail, die and answer late, the sender sends one again, and the operator queues the failed ones again.
//
//   a server takes one; 11 min pass; a server takes one; the last ends well; the first fails for good   // → done
//   a server takes one; the first fails for now; 3 s pass; a server takes one                            // → read again
//   x comes again after it is done                                                                       // → not read again
import { RedeliverFailedDeliveriesHandler } from '@integrations/application/commands/handlers/redeliver-failed-deliveries.handler';
import { RedeliverFailedDeliveriesCommand } from '@integrations/application/commands/redeliver-failed-deliveries.command';
import { ProcessDueDeliveries } from '@integrations/application/services/process-due-deliveries.service';
import {
  type DeliveryKey,
  InboundDelivery,
} from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { InboundDeliveryVersionConflictError } from '@integrations/domain/exceptions/inbound-delivery-version-conflict.error';
import type { InboundDeliveryRepository } from '@integrations/domain/repositories/inbound-delivery.repository';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import { InboundDeliveryId } from '@integrations/domain/value-objects/inbound-delivery-id.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'x comes',
  'y comes',
  'a server takes one',
  'the first ends well',
  'the first fails for now',
  'the first fails for good',
  'the last ends well',
  '3 s pass',
  '11 min pass',
  'queued again',
] as const;

// The last two only begin a history.
type Step =
  | (typeof STEPS)[number]
  | 'just 10 min pass'
  | 'two servers take one at once';

type End = 'well' | 'for now' | 'for good';

const ENDS: Partial<Record<Step, readonly ['first' | 'last', End]>> = {
  'the first ends well': ['first', 'well'],
  'the first fails for now': ['first', 'for now'],
  'the first fails for good': ['first', 'for good'],
  'the last ends well': ['last', 'well'],
};

const PASSES: Partial<Record<Step, number>> = {
  '3 s pass': 3_000,
  '11 min pass': 11 * 60_000,
  'just 10 min pass': 10 * 60_000,
};

const COMES: Partial<Record<Step, 'x' | 'y'>> = {
  'x comes': 'x',
  'y comes': 'y',
};

type State = 'pending' | 'working' | 'done' | 'failed';

interface Seen {
  // Which deliveries were read, in order.
  readonly read: string;
  readonly states: Readonly<Record<string, State>>;
}

const LEASE_MS = 10 * 60_000;
const TRIES = 8;

interface Held {
  readonly came: number;
  state: State;
  // Since when it waits to be read, and when the server that reads it took it.
  due: number;
  taken: number;
  tries: number;
  reading: number;
}

const byRule = (steps: readonly Step[]): readonly Seen[] => {
  const held = new Map<string, Held>();
  const readings: { readonly id: string; readonly number: number }[] = [];
  let now = 0;
  let read = '';

  const free = ({ state, due, taken }: Held): boolean =>
    state === 'pending'
      ? due <= now
      : state === 'working' && taken < now - LEASE_MS;

  const takes = (): void => {
    const waiting = [...held]
      .filter(([, each]) => free(each))
      .sort(
        ([, one], [, other]) => one.due - other.due || one.came - other.came,
      );

    for (const [id, each] of waiting.slice(0, 1)) {
      read += id;
      each.state = 'working';
      each.taken = now;
      each.reading = read.length;
      readings.push({ id, number: read.length });
    }
  };

  const ends = (which: 'first' | 'last', end: End): void => {
    const reading = which === 'first' ? readings.shift() : readings.pop();
    const one = reading && held.get(reading.id);

    // Another server has it now, or ended it.
    if (!one || one.state !== 'working' || one.reading !== reading.number) {
      return;
    }

    one.tries += 1;

    if (end === 'for now' && one.tries < TRIES) {
      one.state = 'pending';
      one.due = now + 1_000 * 2 ** one.tries;
    } else {
      one.state = end === 'well' ? 'done' : 'failed';
    }
  };

  return steps.map((step) => {
    const comes = COMES[step];
    const end = ENDS[step];
    now += PASSES[step] ?? 0;

    if (comes && !held.has(comes)) {
      held.set(comes, {
        came: held.size,
        state: 'pending',
        due: now,
        taken: 0,
        tries: 0,
        reading: 0,
      });
    } else if (step === 'a server takes one') {
      takes();
    } else if (step === 'two servers take one at once') {
      // One is first, and the other goes on to the next delivery, if one waits.
      takes();
      takes();
    } else if (end) {
      ends(...end);
    } else if (step === 'queued again') {
      for (const each of held.values()) {
        if (each.state === 'failed') {
          Object.assign(each, { state: 'pending', due: now, tries: 0 });
        }
      }
    }

    return {
      read,
      states: Object.fromEntries(
        [...held].map(([id, each]) => [id, each.state]),
      ),
    };
  });
};

const START = Date.parse('2026-12-01T10:00:00.000Z');
const GRAFANA = IntegrationKey.of('grafana');
const QUIET: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const settled = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

interface Row {
  readonly delivery: InboundDelivery;
  // As the table keeps it, also while somebody reads the delivery.
  readonly dueAt: number;
}

class Table {
  readonly rows = new Map<string, Row>();
  // How many servers must have read a delivery before the first of them goes on.
  together = 0;
  readonly #goOn: (() => void)[] = [];

  readonly repository = partial<InboundDeliveryRepository>({
    add: async (delivery) => {
      if (this.rows.has(delivery.id.value)) {
        return false;
      }

      this.#store(delivery, 1);
      return true;
    },
    claimCandidates: async (now, max, except) =>
      [...this.rows.values()]
        .filter(
          ({ delivery, dueAt }) =>
            dueAt <= now.getTime() &&
            (delivery.progress.kind === 'pending' ||
              delivery.progress.kind === 'working') &&
            !except.some((each) => each.id.equals(delivery.id)),
        )
        .sort((one, other) => one.dueAt - other.dueAt)
        .slice(0, max)
        .map(({ delivery }) => delivery.key),
    current: async (key) => {
      const read = this.rows.get(key.id.value)?.delivery ?? null;
      await this.#others();

      return read;
    },
    save: async (delivery) => {
      if (
        this.rows.get(delivery.id.value)?.delivery.version !== delivery.version
      ) {
        throw new InboundDeliveryVersionConflictError(delivery.id.value);
      }

      this.#store(delivery, delivery.version + 1);
    },
    failedSince: async (): Promise<readonly DeliveryKey[]> =>
      [...this.rows.values()]
        .filter(({ delivery }) => delivery.progress.kind === 'failed')
        .map(({ delivery }) => delivery.key),
  });

  async #others(): Promise<void> {
    if (this.together === 0) {
      return;
    }
    this.together -= 1;

    if (this.together > 0) {
      await new Promise<void>((resolve) => {
        this.#goOn.push(resolve);
      });
      return;
    }

    for (const goOn of this.#goOn.splice(0)) {
      goOn();
    }
  }

  #store(delivery: InboundDelivery, version: number): void {
    const { integration, to, id, headers, body, causeFiringId } = delivery;
    const { receivedAt, progress, attempts } = delivery;

    this.rows.set(id.value, {
      delivery: InboundDelivery.rehydrate({
        integration,
        to,
        id,
        headers,
        body,
        causeFiringId,
        receivedAt,
        progress,
        attempts,
        version,
      }),
      dueAt:
        progress.kind === 'pending'
          ? progress.dueAt.getTime()
          : (this.rows.get(id.value)?.dueAt ?? 0),
    });
  }
}

const FAILURES: Record<End, DeliveryFailure | null> = {
  well: null,
  'for now': DeliveryFailure.transient('busy'),
  'for good': DeliveryFailure.permanent('unreadable'),
};

const lived = async (steps: readonly Step[]): Promise<readonly Seen[]> => {
  const table = new Table();
  const readings: ((failure: DeliveryFailure | null) => void)[] = [];
  const all: Seen[] = [];
  let now = START;
  let read = '';
  const clock = { now: () => new Date(now), sleep: async () => {} };
  // Another server each time. What it reads ends in a later step, or never.
  const takesOne = (): void => {
    void new ProcessDueDeliveries(
      table.repository,
      {
        execute: ({ delivered }) =>
          new Promise((resolve) => {
            read += delivered.id.value;
            readings.push(resolve);
          }),
      },
      clock,
      QUIET,
      telemetryInMemory(),
      entriesApart(() => new Date(now)).apart,
    ).workOne();
  };

  for (const step of steps) {
    const comes = COMES[step];
    const end = ENDS[step];
    now += PASSES[step] ?? 0;

    if (comes) {
      await table.repository.add(
        InboundDelivery.receive(
          {
            integration: GRAFANA,
            to: null,
            id: InboundDeliveryId.of(comes),
            headers: {},
            body: {},
            causeFiringId: null,
          },
          clock.now(),
        ),
      );
    } else if (step === 'a server takes one') {
      takesOne();
    } else if (step === 'two servers take one at once') {
      // Both have read the same delivery before either claims it.
      table.together = 2;
      takesOne();
      takesOne();
    } else if (end) {
      const [which, how] = end;
      const answer = which === 'first' ? readings.shift() : readings.pop();

      answer?.(FAILURES[how]);
    } else if (step === 'queued again') {
      await new RedeliverFailedDeliveriesHandler(
        table.repository,
        clock,
        QUIET,
      ).execute(new RedeliverFailedDeliveriesCommand(new Date(START), 100));
    }

    await settled();
    all.push({
      read,
      states: Object.fromEntries(
        [...table.rows].map(([id, { delivery }]) => [
          id,
          delivery.progress.kind,
        ]),
      ),
    });
  }

  return all;
};

// Each of the eight tries of one delivery, and one more.
const TRIED_OUT: readonly Step[] = Array.from({ length: TRIES + 1 }).flatMap(
  (): readonly Step[] => [
    'a server takes one',
    'the first fails for now',
    '11 min pass',
  ],
);

const BEGINNINGS: readonly (readonly Step[])[] = [
  ['x comes'],
  ['x comes', 'a server takes one'],
  ['x comes', 'a server takes one', 'just 10 min pass'],
  [
    'x comes',
    'y comes',
    'a server takes one',
    'a server takes one',
    'the first fails for good',
    'the first fails for good',
  ],
  ['x comes', ...TRIED_OUT],
  ['x comes', 'two servers take one at once'],
  ['x comes', 'y comes', 'two servers take one at once'],
];

// A reading can end only where a server took one: without it the step does nothing, and a shorter history says the same.
const isWhole = (steps: readonly Step[]): boolean => {
  let taken = 0;

  return steps.every((step) => {
    taken +=
      step === 'a server takes one'
        ? 1
        : step === 'two servers take one at once'
          ? 2
          : 0;

    return !ENDS[step] || taken-- > 0;
  });
};

oracleProperty({
  id: 'deliveries-worked',
  law: {
    statement:
      'A delivery is stored once, however often it comes, and is not read again once it is done. The one that waited longest is read first. One server at a time reads a delivery, for ten minutes; after that another may take it, and what the first says of it then counts no more. When two servers want the same one at once, one reads it and the other goes on to the next that waits. One that fails for now is read again after two seconds, then after twice as long each time, eight times in all, and is then given up. One that fails for good is given up at once. What was given up is read again only when the operator queues it, with all its tries.',
    authority:
      "inbound-delivery.repository.ts, 'The first ones to claim, in the order they are due.'; process-due-deliveries.service.spec.ts: 'works off everything waiting, oldest first', 'goes on to the next delivery where another server claims the first, or has finished with it', 'waits longer each time the same delivery fails', 'gives a delivery up once it has had its attempts', 'gives a delivery up at once when no retry would mend it' and 'leaves a delivery to the worker that claimed it again after the lease ran out'; inbound-delivery.aggregate.ts, 'Queues a delivery that Spotlight gave up on again, with all its attempts, once its cause is mended.'",
    limits:
      'Two deliveries of one integration, both of which can be loaded, from seven beginnings, with three or four more steps. Two servers want one at the very same moment only in two of these beginnings, once. A server that dies while it reads counts as one that never answers, and spends no try. The table is a stand-in that claims by the same rule, so the SQL of claimCandidates is not checked here; inbound-deliveries.e2e-spec.ts runs it. What a reading does is left out; github-deliveries-tried-again has it.',
  },
  owns: [
    'src/contexts/integrations/application/services/process-due-deliveries.service.ts#ProcessDueDeliveries.workOne',
    'src/contexts/integrations/application/commands/handlers/redeliver-failed-deliveries.handler.ts#RedeliverFailedDeliveriesHandler.execute',
    'src/contexts/integrations/domain/aggregates/inbound-delivery.aggregate.ts#InboundDelivery.claimed',
    'src/contexts/integrations/domain/aggregates/inbound-delivery.aggregate.ts#InboundDelivery.isClaimableAt',
    'src/contexts/integrations/domain/aggregates/inbound-delivery.aggregate.ts#InboundDelivery.worked',
    'src/contexts/integrations/domain/aggregates/inbound-delivery.aggregate.ts#InboundDelivery.failedWith',
    'src/contexts/integrations/domain/aggregates/inbound-delivery.aggregate.ts#InboundDelivery.redelivered',
  ],
  histories: [
    ...new Map(
      BEGINNINGS.flatMap((beginning) =>
        sequences(
          STEPS,
          beginning.length > 2 ||
            beginning.includes('two servers take one at once')
            ? 3
            : 4,
        ).map((steps): readonly Step[] => [...beginning, ...steps]),
      )
        .filter(isWhole)
        .map((each) => [each.join('; '), each]),
    ).values(),
  ],
  label: (steps) => steps.join('; '),
  model: byRule,
  driver: noting(async (steps, observe) => {
    observe('deliveries', await lived(steps));
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'deliveries',
      'each delivery is read in its turn, by one server',
      seen(observations, 'deliveries'),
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
      name: 'the delivery is lost',
      law: 'each delivery is read in its turn, by one server',
      history: { enumerated: 0 },
      corrupt: saying('deliveries', [{ read: '', states: {} }]),
    },
  ],
});
