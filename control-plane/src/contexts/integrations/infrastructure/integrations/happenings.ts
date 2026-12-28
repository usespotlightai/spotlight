import { createHash } from 'node:crypto';

import { OutboundLimitReachedError } from '@integrations/application/errors/outbound-limit-reached.error';
import type { EventNotRead } from '@integrations/application/ports/integration-runtime.port';
import type { LookupCalling } from '@integrations/application/ports/lookup-calls.port';
import type { DeclaredHappening } from '@integrations/domain/value-objects/declared-happening.vo';
import type { RaisedMark } from '@integrations/domain/value-objects/raised-happening.vo';
import type {
  AttachmentsIR,
  CallLookupIR,
  EventIR,
  RaiseIR,
  RequestIR,
  RequestLookupIR,
} from '@integrations/infrastructure/integrations/integration.compile';
import { LOOKUP } from '@integrations/infrastructure/integrations/scopes';
import { requiredValueOf } from '@integrations/infrastructure/integrations/templating';
import type { OutboundResult } from '@integrations/infrastructure/outbound/http-outbound';
import {
  type CelVariables,
  sanitizedForCel,
} from '@platform/expressions/cel-variables';
import { EvaluationBudget } from '@platform/expressions/evaluation-budget';
import type { Expression } from '@platform/expressions/expression-engine.port';
import {
  ExpressionFailedError,
  type ExpressionStoppedError,
  TooLargeToReadError,
} from '@platform/expressions/expression.errors';
import { evaluateText, isTrue, value } from '@platform/expressions/readings';
import { Breather } from '@platform/threads/breather';
import { canonicalJson } from '@shared-kernel/domain/canonical-json';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type {
  Happened,
  InboundAttachment,
  TaskMark,
} from '@work/application/contracts/happenings.contract';

const READ_LATER: unique symbol = Symbol('read later');

export type Enriched = CelVariables | typeof READ_LATER;

export type Enriching = (
  event: EventIR,
  against: CelVariables,
) => Promise<Enriched>;

const identity: Enriching = async (_event, against) => against;

const textOrNull = (text: string | null): string | null =>
  text === '' ? null : text;

export type Fetching = (
  request: RequestIR,
  against: CelVariables,
) => Promise<Uint8Array>;

const capturedFrom = (
  lookup: RequestLookupIR,
  against: CelVariables,
  response: unknown,
): CelVariables => {
  const beside = {
    ...against,
    response: sanitizedForCel(response, 'response'),
  };
  const captured: Record<string, unknown> = {};

  for (const each of lookup.capture) {
    captured[each.name] = value(each.value, beside);
  }

  return { ...against, ...captured };
};

export const requestedFor = async (
  lookup: RequestLookupIR,
  against: CelVariables,
  calling: LookupCalling,
  send: () => Promise<OutboundResult>,
): Promise<Enriched> => {
  if (!calling.request()) {
    return READ_LATER;
  }

  let result: OutboundResult;

  try {
    result = await send();
  } catch (error) {
    if (error instanceof ExpressionFailedError) {
      return against;
    }

    throw error;
  }

  return result.ok ? capturedFrom(lookup, against, result.response) : against;
};

export const calledFor = async (
  lookup: CallLookupIR,
  against: CelVariables,
  calling: LookupCalling,
): Promise<Enriched> => {
  let written: unknown;

  try {
    written = requiredValueOf(lookup.with, against);
  } catch (error) {
    if (error instanceof ExpressionFailedError) {
      calling.unwritten(lookup.tool, error.location);
      return against;
    }

    throw error;
  }

  const attempt = await calling.call(lookup.tool, written);

  if (attempt.kind === 'limit-reached') {
    return READ_LATER;
  }

  if (
    attempt.kind === 'failed' &&
    attempt.fact.kind === 'over-outbound-limit'
  ) {
    throw new OutboundLimitReachedError(attempt.fact.perSecond);
  }

  return attempt.kind === 'answered'
    ? { ...against, [LOOKUP]: sanitizedForCel(attempt.output, 'lookup') }
    : against;
};

const passed = async (
  event: EventIR,
  against: CelVariables,
  enrich: Enriching,
): Promise<Enriched | null> => {
  if (event.whenReadsLookup) {
    const filled = await enrich(event, against);

    return filled === READ_LATER || isTrue(event.when, filled) ? filled : null;
  }

  return isTrue(event.when, against) ? enrich(event, against) : null;
};

// Something half read could open a task without its text, or go round in circles as our own doing not known as such.
const whole = async <T, S>(
  against: CelVariables,
  read: (against: CelVariables) => Promise<T>,
  stopped: () => S,
): Promise<T | S> => {
  // Others are read at the same time with the same budget, so each counts its own.
  const { against: apart, budget } = EvaluationBudget.apart(against);
  const answer = await read(apart);

  return budget.allAnswered ? answer : stopped();
};

const LOOKUPS_AT_ONCE = 4;

// What is read has at most as many values, so a list has more only where an expression repeats them.
const MOST_ITEMS = 20_000;

/** What all events together may read: 100 events that go through the longest list a delivery can have. */
const MOST_READINGS = 51_200;

const OUT_OF_TIME: unique symbol = Symbol('out of time');

interface Reading {
  /** Tells it from the others of its page in the next poll. A delivery is read once, so its readings have none. */
  readonly key: string | null;
  /** The name of its event. */
  readonly name: string;
  readonly event: EventIR;
  readonly declared: DeclaredHappening;
  readonly against: CelVariables;
}

export interface EventsRead {
  readonly happenings: readonly Happened[];
  readonly handled: readonly string[];
  readonly unread: number;
  readonly notRead: readonly EventNotRead[];
}

// As the canonical JSON of the event, the item and which of the same items it is.
const readingKey = (event: string, written: string, nth: number): string =>
  createHash('sha256')
    .update(`[${canonicalJson(event)},`)
    .update(written)
    .update(`,${canonicalJson(nth)}]`)
    .digest('hex')
    .slice(0, 32);

const eventNames = (events: readonly EventIR[]): readonly string[] => {
  const raising = new Map<string, number>();

  return events.map(({ raise }) => {
    const nth = raising.get(raise.happening) ?? 0;
    raising.set(raise.happening, nth + 1);

    return `${raise.happening}#${nth}`;
  });
};

const inOrder = async <T, R>(
  items: readonly T[],
  each: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = [];
  let next = 0;
  let failed = false;
  const work = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const at = next;
      next += 1;

      try {
        results[at] = await each(items[at]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(LOOKUPS_AT_ONCE, items.length) }, work),
  );

  return results;
};

const keysOf = ({ key }: Reading): readonly string[] =>
  key === null ? [] : [key];

const stoppedAt = (
  { location, source }: Expression,
  against: CelVariables,
  reason: string,
  code?: ExpressionStoppedError['code'],
): void =>
  EvaluationBudget.of(against)?.stopped(location ?? source, reason, code);

const itemsOf = (
  forEach: Expression,
  against: CelVariables,
): readonly unknown[] => {
  const list = value(forEach, against);

  if (!Array.isArray(list)) {
    return [];
  }

  if (list.length > MOST_ITEMS) {
    stoppedAt(
      forEach,
      against,
      `answers with ${list.length} items, and the most is ${MOST_ITEMS}`,
    );

    return [];
  }

  return list;
};

/** What is known of each item that is read. Events that go through the same list read the same items. */
class Items {
  readonly #sanitized = new Map<unknown, unknown>();

  readonly #written = new Map<unknown, string>();

  sanitized(item: unknown): unknown {
    if (!this.#sanitized.has(item)) {
      this.#sanitized.set(item, sanitizedForCel(item, 'item'));
    }

    return this.#sanitized.get(item);
  }

  written(sanitized: unknown): string {
    const known = this.#written.get(sanitized);

    if (known !== undefined) {
      return known;
    }

    const text = canonicalJson(sanitized);
    this.#written.set(sanitized, text);

    return text;
  }
}

interface Page {
  readonly readings: readonly Reading[];
  /** The event at which there was no time left to list what is to be read. */
  readonly cutAt: EventIR | null;
  /** The events whose list is left out, each with why. */
  readonly unlisted: readonly EventNotRead[];
}

const notReadFor =
  (reason: string, later: boolean) =>
  ({
    name,
    at: { location, source },
  }: {
    readonly name: string;
    readonly at: Expression;
  }): EventNotRead => ({
    event: name,
    location: location ?? source,
    reason,
    later,
  });

const readingsOf = async (
  events: readonly EventIR[],
  declaring: (happening: string) => DeclaredHappening | null,
  against: CelVariables,
  keyed: boolean,
  breather: Breather,
): Promise<Page> => {
  const names = eventNames(events);
  const readings: Reading[] = [];
  const unlisted: EventNotRead[] = [];
  const items = new Items();
  const whole = EvaluationBudget.of(against) ?? new EvaluationBudget();
  // Only a poll reads the rest another time, so it keeps half of its time to read what it lists.
  const budget = keyed ? new EvaluationBudget(whole.leftMs / 2, whole) : whole;
  const keyOf = (name: string, value: unknown, nth: number): string | null =>
    keyed ? readingKey(name, items.written(value), nth) : null;

  for (const [position, event] of events.entries()) {
    await breather.pause();

    const declared = declaring(event.raise.happening);
    const name = names[position] ?? event.raise.happening;

    if (!declared) {
      continue;
    }

    if (keyed && budget.isUsedUp) {
      return { readings, cutAt: event, unlisted };
    }

    if (!event.forEach) {
      readings.push({
        key: budget.during(() => keyOf(name, against, 0)),
        name,
        event,
        declared,
        against,
      });
      continue;
    }

    const { forEach } = event;
    const own = EvaluationBudget.apart({ ...against, ...budget.asVariable });
    const listed = itemsOf(forEach, own.against);
    const seen = new Map<unknown, number>();

    if (keyed && budget.isUsedUp) {
      return { readings, cutAt: event, unlisted };
    }

    if (readings.length + listed.length > MOST_READINGS) {
      stoppedAt(
        forEach,
        own.against,
        `brings what is read to more than ${MOST_READINGS} items`,
      );
    }

    const without = firstOf(own.budget.unanswered);

    if (without) {
      unlisted.push(notReadFor(without.reason, false)({ name, at: forEach }));
      continue;
    }

    for (const item of listed) {
      await breather.pause();

      if (budget.isUsedUp) {
        if (keyed) {
          return { readings, cutAt: event, unlisted };
        }

        stoppedAt(forEach, against, 'has more items than there was time for');
        break;
      }

      readings.push(
        budget.during(() => {
          const sanitized = items.sanitized(item);
          const same = keyed ? items.written(sanitized) : null;
          const nth = seen.get(same) ?? 0;
          seen.set(same, nth + 1);

          return {
            key: keyOf(name, sanitized, nth),
            name,
            event,
            declared,
            against: { ...against, item: sanitized },
          };
        }),
      );
    }
  }

  return { readings, cutAt: null, unlisted };
};

/** `handledBefore` is what earlier polls of the same page have read, or null where nobody reads the rest later. */
export const readEvents = async (
  events: readonly EventIR[],
  declaring: (happening: string) => DeclaredHappening | null,
  against: CelVariables,
  ourOwn: (against: CelVariables) => boolean,
  enrich: Enriching = identity,
  fetching: Fetching | null = null,
  handledBefore: ReadonlySet<string> | null = null,
): Promise<EventsRead> => {
  const breather = new Breather();
  const budget = EvaluationBudget.of(against);
  const page = await readingsOf(
    events,
    declaring,
    against,
    handledBefore !== null,
    breather,
  );
  const isHandled = ({ key }: Reading): boolean =>
    key !== null && (handledBefore?.has(key) ?? false);
  const readings = page.readings.filter((each) => !isHandled(each));
  const read = await inOrder(readings, async ({ event, declared, against }) => {
    await breather.pause();

    if (budget?.isUsedUp) {
      stoppedAt(event.when, against, 'took too long');

      return OUT_OF_TIME;
    }

    return whole(
      against,
      async (apart) => {
        let raising = false;

        try {
          const filled = await passed(event, apart, enrich);

          if (filled === READ_LATER || filled === null) {
            return filled;
          }

          raising = true;

          return raiseFrom(
            event.raise,
            declared,
            filled,
            ourOwn(filled),
            fetching,
          );
        } catch (error) {
          // What a lookup answered, or a file it lists. The other events do not read it.
          if (error instanceof TooLargeToReadError) {
            stoppedAt(
              event.when,
              apart,
              `reads something of which ${error.message}`,
              'too_large',
            );

            return null;
          }

          // What was not read in time can leave an event without what it is known by.
          if (raising && EvaluationBudget.of(apart)?.allAnswered === false) {
            return null;
          }

          throw error;
        }
      },
      () => (budget?.isUsedUp ? OUT_OF_TIME : null),
    );
  });
  const happenings: Happened[] = [];
  const handled = page.readings.filter(isHandled).flatMap(keysOf);
  const outOfTime: Reading[] = [];
  let unread = 0;

  for (const [at, reading] of readings.entries()) {
    const happened = read[at];

    if (happened === READ_LATER) {
      unread += 1;
    } else if (happened === OUT_OF_TIME) {
      outOfTime.push(reading);
    } else {
      handled.push(...keysOf(reading));

      if (happened) {
        happenings.push(happened);
      }
    }
  }

  if (handledBefore === null) {
    return { happenings, handled, unread, notRead: [] };
  }

  if (page.cutAt && readings.length === 0) {
    stoppedAt(
      page.cutAt.forEach ?? page.cutAt.when,
      against,
      'was not reached in time, also after all before it was read',
    );
  }

  // Each poll gets further, also where one event alone takes all of its time. Otherwise the cursor would stay for ever.
  const gotFurther = handled.length > page.readings.filter(isHandled).length;
  const givenUp = gotFurther ? [] : outOfTime.slice(0, 1);
  const waiting = outOfTime.filter((each) => !givenUp.includes(each));
  const names = eventNames(events);
  const cut = page.cutAt ? events.indexOf(page.cutAt) : events.length;
  const notReached = events.slice(cut).map((event, at) => ({
    name: names[cut + at] ?? event.raise.happening,
    at: event.forEach ?? event.when,
  }));
  const eventsOf = (each: readonly Reading[]) =>
    [...new Map(each.map(({ name, event }) => [name, event.when]))].map(
      ([name, at]) => ({ name, at }),
    );
  const later =
    outOfTime.length -
    givenUp.length +
    (page.cutAt && readings.length > 0 ? 1 : 0);

  return {
    happenings,
    handled: [...handled, ...givenUp.flatMap(keysOf)],
    unread: unread + later,
    notRead: [
      ...page.unlisted,
      ...eventsOf(givenUp).map(
        notReadFor('took all the time of the poll', false),
      ),
      ...eventsOf(waiting).map(notReadFor('was not read in time', true)),
      // With nothing else left to read, the cursor moves on without them.
      ...notReached.map(
        notReadFor('was not reached in time', readings.length > 0),
      ),
    ],
  };
};

const arriving = (
  attachments: AttachmentsIR,
  against: CelVariables,
  fetching: Fetching,
): InboundAttachment[] => {
  const files = value(attachments.each, against);

  if (!Array.isArray(files)) {
    return [];
  }

  return files.flatMap((file) => {
    const per = { ...against, file: sanitizedForCel(file, 'file') };
    const name = evaluateText(attachments.name, per);
    const size = attachments.size
      ? Number(value(attachments.size, per))
      : Number.NaN;

    return nonEmpty(name)
      ? [
          {
            name,
            contentType: attachments.type
              ? evaluateText(attachments.type, per)
              : null,
            size: Number.isFinite(size) ? size : null,
            fetch: () => fetching(attachments.fetch, per),
          },
        ]
      : [];
  });
};

const raiseFrom = (
  raise: RaiseIR,
  declared: DeclaredHappening,
  against: CelVariables,
  ourOwn: boolean,
  fetching: Fetching | null,
): Happened => {
  const raised = declared.raised({
    branch: raise.branch ? evaluateText(raise.branch, against) : null,
    marks: raise.marks.map((mark) => ({
      kind: mark.kind,
      value: evaluateText(mark.value, against) ?? '',
      finds: mark.finds,
    })),
    opening: raise.opens
      ? {
          title: evaluateText(raise.opens.title, against),
          description: raise.opens.description
            ? evaluateText(raise.opens.description, against)
            : null,
          assignEmail: raise.opens.assignBy
            ? evaluateText(raise.opens.assignBy.email, against)
            : null,
        }
      : null,
  });
  const markOf = (each: RaisedMark): TaskMark => ({
    kind: each.kind.value,
    value: each.value,
  });
  const messageText = raise.message
    ? (evaluateText(raise.message, against) ?? '').trim()
    : '';

  return {
    happening: declared.happening.value,
    summary: declared.summary,
    answers: declared.answers,
    continuesChat: raise.continuesChat
      ? isTrue(raise.continuesChat, against)
      : false,
    state: 'raised',
    correlationKeys: {
      branch: raised.branch,
      marks: raised.finding.map(markOf),
    },
    message: messageText ? { body: messageText } : null,
    authorEmail: raise.author
      ? textOrNull(evaluateText(raise.author.email, against))
      : null,
    ourOwn,
    opens: raised.opens
      ? {
          lineRole: raised.opens.opening.lineRole,
          station: raised.opens.opening.station,
          title: raised.opens.title,
          description: raised.opens.description,
          assignEmail: raised.opens.assignEmail,
          marks: raised.marks.map(markOf),
        }
      : null,
    chat: raise.chat
      ? {
          email: textOrNull(evaluateText(raise.chat.by.email, against)),
          harness: raise.chat.harness,
          surroundings: raise.chat.surroundings
            ? textOrNull(evaluateText(raise.chat.surroundings, against))
            : null,
          marks: raised.marks.map((each) => ({
            ...markOf(each),
            finds: each.finds,
          })),
        }
      : null,
    attachments:
      raise.attachments && fetching
        ? arriving(raise.attachments, against, fetching)
        : [],
  };
};
