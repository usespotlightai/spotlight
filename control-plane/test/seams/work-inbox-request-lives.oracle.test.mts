// What an inbox request says as people read it, close it and open it again, and as its asker asks, asks again and settles.
//
//   asks 2; a person resolves it; asks 2 again  // → stays resolved
//   asks 2; a person resolves it; asks 3        // → open again, unread, and asks 3
//   asks 3; a person resolves it; asks 2, one of them new // → open again, unread, and asks 2
//   a person resolves it; settled; asks 1       // → open again
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import { InboxRequestAsks } from '@work/domain/value-objects/inbox-request-asks.vo';
import { InboxRequestId } from '@work/domain/value-objects/inbox-request-id.vo';
import { InboxRequestSubject } from '@work/domain/value-objects/inbox-request-subject.vo';

import { noting, saying, seen, sequences } from './histories';

const START = Date.UTC(2026, 8, 27, 10);
const PEOPLE = ['ada', 'bea'] as const;

const at = (minute: number): Date => new Date(START + minute * 60_000);

type Step =
  | { readonly kind: 'reads'; readonly by: (typeof PEOPLE)[number] }
  // Whether one of the questions was made since the change before.
  | {
      readonly kind: 'asks again';
      readonly asks: number;
      readonly oneIsNew: boolean;
    }
  | { readonly kind: 'still asks'; readonly asks: number }
  | {
      readonly kind:
        | 'settles'
        | 'the asker resolves'
        | 'a person resolves'
        | 'reopens';
    };

const STEPS: readonly Step[] = [
  ...PEOPLE.map((by): Step => ({ kind: 'reads', by })),
  ...[1, 2, 3].flatMap((asks) =>
    [false, true].map((oneIsNew): Step => ({
      kind: 'asks again',
      asks,
      oneIsNew,
    })),
  ),
  { kind: 'still asks', asks: 2 },
  { kind: 'settles' },
  { kind: 'the asker resolves' },
  { kind: 'a person resolves' },
  { kind: 'reopens' },
];

const HISTORIES = sequences(STEPS, 4);

const says = (step: Step): string => {
  switch (step.kind) {
    case 'reads':
      return `${step.by} reads it`;
    case 'asks again':
      return `asks again ${step.asks}${step.oneIsNew ? ', one of them new' : ''}`;
    case 'still asks':
      return `still asks ${step.asks}`;
    case 'settles':
    case 'the asker resolves':
    case 'a person resolves':
    case 'reopens':
      return step.kind;
  }
};

interface Standing {
  readonly openedAt: number;
  readonly closed: { readonly at: number; readonly byAPerson: boolean } | null;
  readonly asks: number;
  readonly readBy: readonly string[];
}

// What the news of one change is, by the names that subscribers know.
const news = (name: string): string => `inbox-request.${name}`;

const after = (
  was: Standing,
  step: Step,
  minute: number,
): { readonly is: Standing; readonly news: readonly string[] } => {
  const same = { is: was, news: [] };
  const asking = (asks: number) =>
    was.asks === asks
      ? same
      : { is: { ...was, asks }, news: [news('asks-changed')] };
  const closing = (byAPerson: boolean) => ({
    is: { ...was, closed: { at: minute, byAPerson } },
    news: [news('resolved')],
  });
  const opening = (asks: number) => ({
    is: { openedAt: minute, closed: null, asks, readBy: [] },
    news: [
      news('reopened'),
      ...(asks === was.asks ? [] : [news('asks-changed')]),
    ],
  });

  switch (step.kind) {
    case 'reads':
      return was.closed || was.readBy.includes(step.by)
        ? same
        : {
            is: { ...was, readBy: [...was.readBy, step.by] },
            news: [news('marked-read')],
          };
    case 'still asks':
      return was.closed ? same : asking(step.asks);
    case 'asks again':
      if (!was.closed) {
        return asking(step.asks);
      }

      return was.closed.byAPerson && !step.oneIsNew && step.asks <= was.asks
        ? same
        : opening(step.asks);
    case 'settles':
      if (!was.closed) {
        return closing(false);
      }

      return was.closed.byAPerson
        ? {
            is: { ...was, closed: { ...was.closed, byAPerson: false } },
            news: [],
          }
        : same;
    case 'the asker resolves':
    case 'a person resolves':
      return was.closed ? same : closing(step.kind === 'a person resolves');
    case 'reopens':
      return was.closed ? opening(was.asks) : same;
  }
};

// Nobody needs to hear of an opening that closed before it was told.
const untold = (
  before: readonly string[],
  told: readonly string[],
): readonly string[] => [
  ...(told.includes(news('resolved'))
    ? before.filter(
        (each) => each !== news('opened') && each !== news('reopened'),
      )
    : before),
  ...told,
];

const taken = (
  request: InboxRequest,
  step: Step,
  minute: number,
  newestAt: number,
): InboxRequest => {
  const now = at(minute);

  switch (step.kind) {
    case 'reads':
      return request.readBy(UserId.of(step.by), now);
    case 'asks again':
      return request.asksAgain(
        InboxRequestAsks.of(step.asks),
        at(newestAt),
        now,
      );
    case 'still asks':
      return request.stillAsks(InboxRequestAsks.of(step.asks));
    case 'settles':
      return request.settled(now);
    case 'the asker resolves':
      return request.resolve(now);
    case 'a person resolves':
      return request.resolve(now, true);
    case 'reopens':
      return request.reopen(now);
  }
};

interface Expected {
  readonly kept: readonly boolean[];
  readonly told: readonly (readonly string[])[];
  readonly quiet: readonly string[];
  readonly standing: ReturnType<typeof standingOf>;
}

const standingOf = (request: InboxRequest) => ({
  createdAt: request.createdAt.toISOString(),
  openedAt: request.openedAt.toISOString(),
  open: request.open,
  resolvedAt: request.resolvedAt?.toISOString() ?? null,
  byAPerson: request.resolvedByAPerson,
  asks: request.asks.value,
  unreadBy: PEOPLE.filter((each) => request.unreadBy(UserId.of(each))),
});

const toldBy = (request: InboxRequest): readonly string[] =>
  request.pullEvents().map((each) => each.kind);

oracleProperty({
  id: 'work-inbox-request-lives',
  law: {
    statement:
      'An inbox request opens unread, asking one question. While it is open, each person reads it for themselves, and its asker can change how many questions it asks, which makes it unread for nobody. Closed, it is unread for nobody. Asked again, it opens again, unread, except where a person closed it, it asks no more questions than when they did, and none was made since. Once its asker says that nothing is left to ask, what a person closed counts as closed by the asker, so the next question opens it. A change that changes nothing keeps the same request and tells nobody. Each other change tells its subscribers once, but an opening that closes before it was told is never told.',
    authority:
      "inbox-request.aggregate.spec.ts: 'asks again: counts while open, reopens what settled, and keeps a person’s resolve until it asks more than it showed', 'comes back after a person closed it for a question made since, even where it asks fewer', 'settles: resolves while open, and forgets a person’s resolve once nothing is left to ask', 'is read by each person for themselves, once', 'reopens unread once resolved, opened again but created when it was, and leaves an open inbox request as it is' and 'records nothing of a reopening resolved before it was published'. That more questions on an open request do not make it unread is the code's own.",
    limits:
      'One request, two people, up to four changes, a minute apart, with a clock that never goes back. What a stored request may not be is checked by the unit tests; here each request that these changes make can be stored and read back.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.readBy',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.unreadBy',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.stillAsks',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.asksAgain',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.settled',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.resolve',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.reopen',
  ],
  histories: HISTORIES,
  label: (steps) => steps.map(says).join('; ') || 'nothing happens',
  model: (steps): Expected => {
    let is: Standing = { openedAt: 0, closed: null, asks: 1, readBy: [] };
    let quiet: readonly string[] = [news('opened')];
    const told: (readonly string[])[] = [quiet];
    const kept: boolean[] = [];

    for (const [index, step] of steps.entries()) {
      const next = after(is, step, index + 1);

      kept.push(next.is === is);
      told.push(next.news);
      quiet = untold(quiet, next.news);
      is = next.is;
    }
    const { closed } = is;

    return {
      kept,
      told,
      quiet,
      standing: {
        createdAt: at(0).toISOString(),
        openedAt: at(is.openedAt).toISOString(),
        open: closed === null,
        resolvedAt: closed ? at(closed.at).toISOString() : null,
        byAPerson: closed?.byAPerson ?? false,
        asks: is.asks,
        unreadBy: closed
          ? []
          : PEOPLE.filter((each) => !is.readBy.includes(each)),
      },
    };
  },
  driver: noting((steps, observe) => {
    const created = () =>
      InboxRequest.create({
        id: InboxRequestId.of('request_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        taskId: TaskId.of('task_1'),
        form: 'task-proposals',
        about: InboxRequestSubject.of('run_1'),
        now: at(0),
      });
    let quiet = created();
    let request = created();
    const told = [toldBy(request)];
    const kept: boolean[] = [];
    let newestAt = 0;

    for (const [index, step] of steps.entries()) {
      if (step.kind === 'asks again' && step.oneIsNew) {
        newestAt = index + 0.5;
      }
      const next = taken(request, step, index + 1, newestAt);

      kept.push(next === request);
      told.push(next === request ? [] : toldBy(next));
      quiet = taken(quiet, step, index + 1, newestAt);
      // As the next change finds it: stored and read back.
      request = next === request ? next : InboxRequest.rehydrate(next);
    }

    observe('kept', kept);
    observe('told', told);
    observe('quiet', toldBy(quiet));
    observe('standing', standingOf(request));
    observe('unstored', standingOf(quiet));
  }),
  check: (_steps, observations, expected: Expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'standing',
      'what the inbox shows of it',
      seen(observations, 'standing'),
      expected.standing,
    ) ??
    differs(
      'unstored',
      'the same when the changes are made in one go',
      seen(observations, 'unstored'),
      expected.standing,
    ) ??
    differs(
      'kept',
      'the same request where nothing changes',
      seen(observations, 'kept'),
      expected.kept,
    ) ??
    differs(
      'told',
      'what each change tells',
      seen(observations, 'told'),
      expected.told,
    ) ??
    differs(
      'quiet',
      'what is told of changes made in one go',
      seen(observations, 'quiet'),
      expected.quiet,
    ) ??
    pass,
  calibrations: [
    {
      name: 'an opening is told after it closed',
      law: 'what is told of changes made in one go',
      history: {
        enumerated: HISTORIES.findIndex(
          (each) => each.length === 1 && each[0]?.kind === 'the asker resolves',
        ),
      },
      corrupt: saying('quiet', [news('opened'), news('resolved')]),
    },
    {
      name: 'a change is told twice',
      law: 'what each change tells',
      history: { enumerated: 0 },
      corrupt: saying('told', [[news('opened'), news('opened')]]),
    },
  ],
});
