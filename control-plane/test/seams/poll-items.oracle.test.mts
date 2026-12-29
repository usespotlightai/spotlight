// The items of a service that Spotlight polls, while polls overlap, die, run into their limit of lookups, or find the service or Work out of order.
//
//   an item comes; polled, dies before it stores; an item comes; polled   // → each is raised once
//   two items come; polled, looks up one; an item comes; polled          // → the second and the third follow, the first is not raised again
//   a slow poll begins; polled; the slow poll goes on                     // → nothing is raised twice, and the cursor does not go back
import type {
  TeamDirectoryPort,
  TeamProfile,
} from '@identity/application/ports/team-directory.port';
import { unscoped } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { DeliveryReactionsPort } from '@integrations/application/ports/delivery-reactions.port';
import { callingNothing } from '@integrations/application/ports/lookup-calls.fake-spec';
import { noFiles } from '@integrations/application/ports/notice-file-reader.fake-spec';
import { ProcessDuePolls } from '@integrations/application/services/process-due-polls.service';
import type { PollCursorRepository } from '@integrations/domain/repositories/poll-cursor.repository';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import { CompiledIntegrationRuntime } from '@integrations/infrastructure/integrations/compiled-integration.runtime';
import { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import type { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import type {
  HttpOutbound,
  OutboundResult,
} from '@integrations/infrastructure/outbound/http-outbound';
import { noNetwork } from '@integrations/infrastructure/outbound/network-outbound.fake-spec';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { clientsFrom } from '@integrations/integrations.clients.fake-spec';
import { FakePollCursors } from '@integrations/integrations.cursors.fake-spec';
import { defined } from '@integrations/integrations.definitions.fake-spec';
import { operationsContaining } from '@integrations/integrations.documents.fake-spec';
import {
  callingNoServer,
  discoveringNothing,
} from '@integrations/integrations.mcp.fake-spec';
import {
  callAuthFor,
  injecting,
} from '@integrations/integrations.secrets.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'an item comes',
  'polled',
  'polled, looks up one',
  'polled, Work fails after one',
  'polled, dies before it stores',
  'polled, the service is down',
  'a slow poll begins',
  'the slow poll goes on',
] as const;

type Step = (typeof STEPS)[number];

// Enough polls to come to every item.
const TO_THE_END: readonly Step[] = ['polled', 'polled', 'polled', 'polled'];

// The service lists so many at a time.
const PAGE = 3;

interface Seen {
  readonly raised: readonly number[];
  readonly cursor: number;
}

interface Poll {
  readonly turn: number;
  readonly from: number;
  readonly before: readonly number[];
  readonly listed: readonly number[];
}

const byRule = (steps: readonly Step[]): readonly Seen[] => {
  const raised: number[] = [];
  const slow: Poll[] = [];
  let items = 0;
  let cursor = 0;
  let handled: readonly number[] = [];
  let turn = 0;

  const begins = (): Poll => {
    turn += 1;

    return {
      turn,
      from: cursor,
      before: handled,
      listed: Array.from({ length: items }, (_, at) => at + 1)
        .filter((each) => each > cursor)
        .slice(0, PAGE),
    };
  };

  const ends = (poll: Poll, step: Step): void => {
    if (step === 'polled, the service is down') {
      return;
    }

    const open = poll.listed.filter((each) => !poll.before.includes(each));
    const read = step === 'polled, looks up one' ? open.slice(0, 1) : open;
    const news = read.filter((each) => !raised.includes(each));

    if (step === 'polled, Work fails after one' && news.length > 0) {
      raised.push(...news.slice(0, 1));
      return;
    }

    raised.push(...news);

    // One that lost its turn stores nothing.
    if (step === 'polled, dies before it stores' || poll.turn !== turn) {
      return;
    }

    if (read.length === open.length) {
      cursor = Math.max(poll.from, ...poll.listed);
      handled = [];
    } else {
      handled = [...poll.before, ...read];
    }
  };

  return steps.map((step) => {
    if (step === 'an item comes') {
      items += 1;
    } else if (step === 'a slow poll begins') {
      slow.push(begins());
    } else if (step === 'the slow poll goes on') {
      for (const poll of slow.splice(0, 1)) {
        ends(poll, step);
      }
    } else {
      ends(begins(), step);
    }

    return { raised: [...raised], cursor };
  });
};

const TEAM = TeamId.of('team_1');

const FILE = `
integration: linear
poll:
  every: 60s
  request:
    method: GET
    url: https://api.linear.app/issues
  cursor: '\${{ body.lastId }}'
  events:
    - forEach: '\${{ body.issues }}'
      when: '\${{ item.done }}'
      lookup:
        request:
          method: GET
          url: https://api.linear.app/issues/\${{ item.id }}
        capture:
          open: '\${{ response.open }}'
      raise:
        happening: linear.issue.completed
        label: Done
        summary: Done.
        marks:
          - kind: linear.issue
            value: '\${{ item.id }}'
`;

const RUNS_EVERY_MS = 61_000;

const DEFINED = [{ teamId: TEAM, integrations: [defined(FILE)] }];

const EXPRESSIONS = new CelExpressionEngine();

const answering = (response: unknown): OutboundResult => ({
  ok: true,
  status: 200,
  response,
  capture: {},
});

const settled = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

class Service {
  items = 0;

  listedFrom(cursor: number): OutboundResult {
    const issues = Array.from({ length: this.items }, (_, at) => at + 1)
      .filter((each) => each > cursor)
      .slice(0, PAGE)
      .map((each) => ({ id: String(each), done: true }));

    return answering({
      issues,
      lastId: issues.length > 0 ? issues[issues.length - 1].id : String(cursor),
    });
  }
}

class Spotlight {
  readonly service = new Service();
  readonly raised: number[] = [];

  readonly #cursors = new FakePollCursors();
  readonly #processed = new Set<string>();
  readonly #slow: { goOn: () => void; over: Promise<void> }[] = [];
  #now = Date.parse('2026-12-01T10:00:00.000Z');

  get cursor(): number {
    return Number(this.#cursors.stateOf(TEAM, 'linear')?.cursor ?? 0);
  }

  async polled(step: Step): Promise<void> {
    this.#now += RUNS_EVERY_MS;

    let dies = (): void => {};
    const died = new Promise<void>((resolve) => {
      dies = resolve;
    });

    await Promise.race([this.#server(step, dies).processDue(), died]);
  }

  async slowBegins(): Promise<void> {
    this.#now += RUNS_EVERY_MS;

    let goOn = (): void => {};
    const waits = new Promise<void>((resolve) => {
      goOn = resolve;
    });
    let asked = (): void => {};
    const asks = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const over = this.#server(
      'polled',
      () => {},
      async () => {
        asked();
        await waits;
      },
    ).processDue();

    this.#slow.push({ goOn, over });
    await asks;
    await settled();
  }

  async slowGoesOn(): Promise<void> {
    for (const { goOn, over } of this.#slow.splice(0, 1)) {
      goOn();
      await over;
    }
  }

  // Each poll is of another server, so nothing is kept but what was stored.
  #server(
    step: Step,
    dies: () => void,
    held: () => Promise<void> = async () => {},
  ): ProcessDuePolls {
    const now = this.#now;
    let lookups = step === 'polled, looks up one' ? 1 : PAGE;
    let reacted = false;
    const cursors = partial<PollCursorRepository>({
      of: (team, integration) => this.#cursors.of(team, integration),
      save: async (cursor) => {
        if (reacted && step === 'polled, dies before it stores') {
          dies();
          return new Promise(() => {});
        }

        return this.#cursors.save(cursor);
      },
    });
    const outbound = partial<HttpOutbound>({
      run: async (_request: unknown, against: Record<string, unknown>) => {
        if ('item' in against) {
          return answering({ open: true });
        }

        const listed = this.service.listedFrom(Number(against.cursor));
        await held();

        return step === 'polled, the service is down'
          ? { ...listed, ok: false, status: 503 }
          : listed;
      },
    });
    const reactions: DeliveryReactionsPort = {
      react: async (_workspace, _team, happenings, receivedAs) => {
        reacted = true;

        for (const each of happenings) {
          const value = each.correlationKeys.marks[0]?.value ?? '';
          const key = `${receivedAs}\n${value}`;

          if (receivedAs === null || !this.#processed.has(key)) {
            this.#processed.add(key);
            this.raised.push(Number(value));

            if (step === 'polled, Work fails after one') {
              return DeliveryFailure.transient('Work is down');
            }
          }
        }

        return null;
      },
    };

    return new ProcessDuePolls(
      partial<DefinedIntegrationsPort>({ everywhere: async () => DEFINED }),
      new CompiledIntegrationRuntime(
        new IntegrationReader(EXPRESSIONS, operationsContaining()),
        outbound,
        clientsFrom(),
        partial<OAuth2Exchange>({}),
        discoveringNothing(),
        callingNoServer(),
        unlimited,
        unscoped,
        noNetwork,
        noFiles,
      ),
      partial<TeamDirectoryPort>({
        find: async () =>
          partial<TeamProfile>({
            id: TEAM,
            workspaceId: WorkspaceId.of('ws_1'),
          }),
      }),
      callAuthFor(injecting().injection),
      cursors,
      reactions,
      {
        forRead: () => ({
          ...callingNothing,
          request: () => {
            lookups -= 1;
            return lookups >= 0;
          },
        }),
      },
      { now: () => new Date(now), sleep: async () => {} },
      { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
      entriesApart(() => new Date(now)).apart,
    );
  }
}

const lived = async (steps: readonly Step[]): Promise<readonly Seen[]> => {
  const spotlight = new Spotlight();
  const all: Seen[] = [];

  for (const step of steps) {
    if (step === 'an item comes') {
      spotlight.service.items += 1;
    } else if (step === 'a slow poll begins') {
      await spotlight.slowBegins();
    } else if (step === 'the slow poll goes on') {
      await spotlight.slowGoesOn();
    } else {
      await spotlight.polled(step);
    }

    all.push({ raised: [...spotlight.raised], cursor: spotlight.cursor });
  }

  return all;
};

const ITEM: Step = 'an item comes';

const itemsOf = (steps: readonly Step[]): readonly number[] =>
  steps.filter((each) => each === ITEM).map((_, at) => at + 1);

oracleProperty({
  id: 'poll-items',
  law: {
    statement:
      'Each item that a polled service lists is raised once, in the order of the service, however often its page is polled. A poll begins where the last one that stored its cursor ended. Where it could look up only some items of a page, it raises those, and the next polls raise the others and not the first ones again, before the cursor moves. Where the service or Work fails, or the server dies before it stores the cursor, the same page is polled again, and only what was not raised yet is raised. A poll that somebody took over raises nothing twice and moves no cursor.',
    authority:
      "integrations.polls.spec.ts: 'names what it received by the cursor it polled from, so a poll taken again acts once', 'reads the events past its limit of lookup calls on the next poll, and moves its cursor only then', 'keeps its cursor and does not react when the service answers with an error' and 'will not move the cursor back when a later poll got the turn'; poll-cursor.aggregate.spec.ts, 'keeps its cursor and what it read of the page where a poll left events for later' and 'forgets what it read once it moves its cursor'.",
    limits:
      'One integration of one team, whose service lists at most three items at a time, only those after the cursor, and always names a cursor: with one that names none on a page Spotlight begins again at the start. Every item raises something different; Work takes equal ones of one page as one. What Work does with an item is a stand-in that knows an item by the name of the page and its mark, as ReactToHappenings does. Up to four steps after a first item, or three after three items, and then four polls without trouble.',
  },
  owns: [
    'src/contexts/integrations/application/services/process-due-polls.service.ts#ProcessDuePolls.processDue',
    'src/contexts/integrations/domain/aggregates/poll-cursor.aggregate.ts#PollCursor.happeningsKeyFor',
    'src/contexts/integrations/domain/aggregates/poll-cursor.aggregate.ts#PollCursor.advancedTo',
    'src/contexts/integrations/domain/aggregates/poll-cursor.aggregate.ts#PollCursor.keptWith',
    'src/contexts/integrations/domain/aggregates/poll-cursor.aggregate.ts#PollCursor.claimed',
    'src/contexts/integrations/infrastructure/integrations/happenings.ts#readEvents',
  ],
  histories: [
    ...new Map(
      [
        ...sequences(STEPS, 4).map((steps): readonly Step[] => [
          ITEM,
          ...steps,
        ]),
        // A page that takes three polls to look up.
        ...sequences(STEPS, 3).map((steps): readonly Step[] => [
          ITEM,
          ITEM,
          ITEM,
          ...steps,
        ]),
      ].map((steps) => [steps.join('; '), steps]),
    ).values(),
  ],
  label: (steps) => steps.join('; '),
  model: (steps) => byRule([...steps, ...TO_THE_END]),
  driver: noting(async (steps, observe) => {
    const all = await lived([...steps, ...TO_THE_END]);

    observe('polls', all);
    observe('raised', all[all.length - 1].raised);
  }),
  check: (steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'polls',
      'each poll raises what is new',
      seen(observations, 'polls'),
      expected,
    ) ??
    differs(
      'raised',
      'every item is raised once',
      seen(observations, 'raised'),
      itemsOf(steps),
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
      name: 'nothing is raised',
      law: 'each poll raises what is new',
      history: { enumerated: 0 },
      corrupt: saying('polls', []),
    },
    {
      name: 'the item is raised twice',
      law: 'every item is raised once',
      history: { enumerated: 0 },
      corrupt: saying('raised', [1, 1]),
    },
  ],
});
