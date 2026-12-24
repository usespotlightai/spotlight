import { createHash } from 'node:crypto';

import { OutboundLimitReachedError } from '@integrations/application/errors/outbound-limit-reached.error';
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
import { ExpressionFailedError } from '@platform/expressions/expression.errors';
import { evaluateText, isTrue, value } from '@platform/expressions/readings';
import { canonicalJson } from '@shared-kernel/domain/canonical-json';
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
  const beside = { ...against, response: sanitizedForCel(response) };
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
    ? { ...against, [LOOKUP]: sanitizedForCel(attempt.output) }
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

const LOOKUPS_AT_ONCE = 4;

interface Reading {
  readonly key: string;
  readonly event: EventIR;
  readonly declared: DeclaredHappening;
  readonly against: CelVariables;
}

export interface EventsRead {
  readonly happenings: readonly Happened[];
  readonly handled: readonly string[];
  readonly unread: number;
}

const readingKey = (event: string, item: unknown, nth: number): string =>
  createHash('sha256')
    .update(canonicalJson([event, item, nth]))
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

const readingsOf = (
  events: readonly EventIR[],
  declaring: (happening: string) => DeclaredHappening | null,
  against: CelVariables,
): Reading[] => {
  const names = eventNames(events);

  return events.flatMap((event, position) => {
    const declared = declaring(event.raise.happening);
    const name = names[position];

    if (!declared) {
      return [];
    }

    if (!event.forEach) {
      return [{ key: readingKey(name, against, 0), event, declared, against }];
    }

    const list = value(event.forEach, against);

    if (!Array.isArray(list)) {
      return [];
    }

    const seen = new Map<string, number>();

    return list.map((item: unknown) => {
      const sanitized = sanitizedForCel(item);
      const written = canonicalJson(sanitized);
      const nth = seen.get(written) ?? 0;
      seen.set(written, nth + 1);

      return {
        key: readingKey(name, sanitized, nth),
        event,
        declared,
        against: { ...against, item: sanitized },
      };
    });
  });
};

export const readEvents = async (
  events: readonly EventIR[],
  declaring: (happening: string) => DeclaredHappening | null,
  against: CelVariables,
  ourOwn: (against: CelVariables) => boolean,
  enrich: Enriching = identity,
  fetching: Fetching | null = null,
  handledBefore: ReadonlySet<string> = new Set(),
): Promise<EventsRead> => {
  const page = readingsOf(events, declaring, against);
  const readings = page.filter((each) => !handledBefore.has(each.key));
  const filled = await inOrder(readings, (each) =>
    passed(each.event, each.against, enrich),
  );
  const happenings: Happened[] = [];
  const handled = page
    .filter((each) => handledBefore.has(each.key))
    .map(({ key }) => key);
  let unread = 0;

  readings.forEach(({ key, event, declared }, at) => {
    const read = filled[at];

    if (read === READ_LATER) {
      unread += 1;
      return;
    }

    handled.push(key);

    if (read) {
      happenings.push(
        raiseFrom(event.raise, declared, read, ourOwn(read), fetching),
      );
    }
  });

  return { happenings, handled, unread };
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
    const per = { ...against, file: sanitizedForCel(file) };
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
