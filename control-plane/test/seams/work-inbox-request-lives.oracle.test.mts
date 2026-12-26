// What an inbox request says as people read it, close it and open it again, and as its asker asks, asks again and settles.
//
//   asks 2; a person resolves it; asks 2 again  // → stays resolved
//   asks 2; a person resolves it; asks 3        // → open again, unread, and asks 3
//   asks 3; a person resolves it; asks 2, one of them new // → open again, unread, and asks 2
//   a person resolves it; settled; asks 1       // → open again
//   ada reads it; a question is made; bea reads it; asks 2 // → unread for ada, read for bea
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

// When the newest question was made, in minutes from the change before. The inbox can hear of a question only after somebody read the item.
const NEWEST = {
  'none of them new': null,
  'one of them made since': 0.5,
  'one of them made as the change before': 0,
  'one of them made before the change before': -0.5,
  'one of them stamped by a clock ahead': 1.5,
} as const;

type Step =
  | {
      readonly kind: 'reads';
      readonly by: (typeof PEOPLE)[number];
      readonly behind?: true;
    }
  | {
      readonly kind: 'asks again';
      readonly asks: number;
      readonly newest: keyof typeof NEWEST;
    }
  | { readonly kind: 'still asks'; readonly asks: number }
  | {
      readonly kind:
        | 'settles'
        | 'the asker resolves'
        | 'a person resolves'
        | 'reopens';
      // Through a server whose clock is two minutes behind.
      readonly behind?: true;
    };

const STEPS: readonly Step[] = [
  ...PEOPLE.map((by): Step => ({ kind: 'reads', by })),
  ...[1, 2, 3].flatMap((asks) =>
    (['none of them new', 'one of them made since'] as const).map(
      (newest): Step => ({ kind: 'asks again', asks, newest }),
    ),
  ),
  ...(
    [
      'one of them made as the change before',
      'one of them made before the change before',
      'one of them stamped by a clock ahead',
    ] as const
  ).map((newest): Step => ({ kind: 'asks again', asks: 2, newest })),
  { kind: 'still asks', asks: 2 },
  { kind: 'settles' },
  { kind: 'the asker resolves' },
  { kind: 'a person resolves' },
  { kind: 'reopens' },
  { kind: 'reads', by: 'ada', behind: true },
  { kind: 'a person resolves', behind: true },
  { kind: 'reopens', behind: true },
];

const HISTORIES = sequences(STEPS, 4);

const isBehind = (step: Step): boolean => 'behind' in step;

const says = (step: Step): string => {
  const behind = isBehind(step) ? ', through a server behind' : '';

  switch (step.kind) {
    case 'reads':
      return `${step.by} reads it${behind}`;
    case 'asks again':
      return `asks again ${step.asks}, ${step.newest}`;
    case 'still asks':
      return `still asks ${step.asks}`;
    case 'settles':
    case 'the asker resolves':
    case 'a person resolves':
    case 'reopens':
      return `${step.kind}${behind}`;
  }
};

interface Standing {
  readonly openedAt: number;
  readonly closed: { readonly at: number; readonly byAPerson: boolean } | null;
  readonly asks: number;
  readonly reads: readonly { readonly by: string; readonly at: number }[];
}

// When the newest question was made, once the change of that place came.
const newestAfter = (step: Step, index: number, before: number): number => {
  const since = step.kind === 'asks again' ? NEWEST[step.newest] : null;

  return since === null ? before : index + since;
};

// What the clock says as a change comes, by the server that takes it.
const clockOf = (step: Step, index: number): number =>
  index + 1 - (isBehind(step) ? 2 : 0);

// What the news of one change is, by the names that subscribers know.
const news = (name: string): string => `inbox-request.${name}`;

const after = (
  was: Standing,
  step: Step,
  minute: number,
  newestAt: number,
): { readonly is: Standing; readonly news: readonly string[] } => {
  const same = { is: was, news: [] };
  const asking = (asks: number) =>
    was.asks === asks
      ? same
      : { is: { ...was, asks }, news: [news('asks-changed')] };
  // Nobody reads or closes it before it opened, whatever their server's clock says.
  const actedAt = Math.max(minute, was.openedAt);
  const closing = (byAPerson: boolean) => ({
    is: { ...was, closed: { at: actedAt, byAPerson } },
    news: [news('resolved')],
  });
  const opening = (asks: number, from = minute) => ({
    is: {
      openedAt: Math.max(from, was.closed?.at ?? 0),
      closed: null,
      asks,
      reads: [],
    },
    news: [
      news('reopened'),
      ...(asks === was.asks ? [] : [news('asks-changed')]),
    ],
  });
  // Whoever read it before the newest question was made has not seen that one.
  const askingOpen = (asks: number) => {
    const reads = was.reads.filter((each) => each.at >= newestAt);

    return reads.length === was.reads.length
      ? asking(asks)
      : {
          is: { ...was, openedAt: newestAt, asks, reads },
          news: opening(asks).news,
        };
  };

  switch (step.kind) {
    case 'reads':
      return was.closed || was.reads.some(({ by }) => by === step.by)
        ? same
        : {
            is: {
              ...was,
              reads: [...was.reads, { by: step.by, at: actedAt }],
            },
            news: [news('marked-read')],
          };
    case 'still asks':
      return was.closed ? same : asking(step.asks);
    case 'asks again':
      if (!was.closed) {
        return askingOpen(step.asks);
      }

      return was.closed.byAPerson &&
        newestAt <= was.closed.at &&
        step.asks <= was.asks
        ? same
        : opening(step.asks, Math.max(minute, newestAt));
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
      'An inbox request opens unread, asking one question. While it is open, each person reads it for themselves, and its asker can change how many questions it asks, which alone makes it unread for nobody. Asked again with a question that was made after some people read it, it is unread for these people again, and counts as opened when that question was made; whoever read it since, or in the same moment, has read it. No read, close or opening counts as earlier than what it follows, whatever the clock of its server says. Closed, it is unread for nobody. Asked again, it opens again, unread, except where a person closed it, it asks no more questions than when they did, and none was made since. Once its asker says that nothing is left to ask, what a person closed counts as closed by the asker, so the next question opens it. A change that changes nothing keeps the same request and tells nobody. Each other change tells its subscribers once, but an opening that closes before it was told is never told.',
    authority:
      "inbox-request.aggregate.spec.ts: 'asks again: counts while open, reopens what settled, and keeps a person’s resolve until it asks more than it showed', 'comes back after a person closed it for a question made since, even where it asks fewer', 'becomes unread, while open, for whoever read it before the newest question was made', 'becomes unread for a new question also where another one was decided, so that it asks as many as before', 'is unread and announced once for a question stamped ahead, whatever comes after it was read', 'can be read, closed and opened again by a server that is behind, and loads each time', 'stays read where no question is newer than the read, however many it asks', 'counts as opened when it was where nobody read it, so that it is not announced again', 'settles: resolves while open, and forgets a person’s resolve once nothing is left to ask', 'is read by each person for themselves, once', 'reopens unread once resolved, opened again but created when it was, and leaves an open inbox request as it is' and 'records nothing of a reopening resolved before it was published'.",
    limits:
      'One request, two people, up to four changes, a minute apart. A question can be made half a minute before or after the change before, or with it, or be stamped half a minute ahead. One server is two minutes behind; it takes reads, closes and openings, but no questions. What a stored request may not be is checked by the unit tests; here each request that these changes make can be stored and read back.',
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
    let is: Standing = { openedAt: 0, closed: null, asks: 1, reads: [] };
    let quiet: readonly string[] = [news('opened')];
    const told: (readonly string[])[] = [quiet];
    const kept: boolean[] = [];
    let newestAt = 0;

    for (const [index, step] of steps.entries()) {
      newestAt = newestAfter(step, index, newestAt);
      const next = after(is, step, clockOf(step, index), newestAt);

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
          : PEOPLE.filter((each) => !is.reads.some(({ by }) => by === each)),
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
      newestAt = newestAfter(step, index, newestAt);
      const next = taken(request, step, clockOf(step, index), newestAt);

      kept.push(next === request);
      told.push(next === request ? [] : toldBy(next));
      quiet = taken(quiet, step, clockOf(step, index), newestAt);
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
