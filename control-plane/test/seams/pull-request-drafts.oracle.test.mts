// When a pull request was first ready for review, and when it was a draft again, whatever webhooks arrive.
//
//   opened as draft at 0, ready at 1, draft at 2, ready at 3   // → ready since 1, a draft from 2 to 3
//   the same, and 'ready at 1' arrives last                    // → ready since 1
//
// Each law is one the code states already, in its comments and plain tests; none is a new decision.
// Limits: the turns of one pull request, three at most, each in a second of its own.
import { PullRequestUpdated } from '@github/domain/events/pull-request-updated.event';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';
import {
  FROM,
  NOW,
  OPENED_AT,
  PullRequestsInMemory,
  snapshotOf,
  syncOver,
  URL_7,
} from './pull-requests-in-memory';

interface History {
  readonly openedAs: 'draft' | 'ready';
  // What GitHub did after it opened, a second apart: turned it, or changed something else.
  readonly turns: readonly ('turn' | 'edit')[];
  // The webhooks that arrive, in order: 0 is the opening, and n the nth of the turns.
  readonly arrivals: readonly number[];
}

// What one webhook says: whether it is a draft, and whether that is what just changed.
interface Said {
  readonly at: number;
  readonly draft: boolean;
  readonly turned: boolean;
}

const TURNS: readonly History['turns'][] = [
  ['turn', 'turn', 'turn'],
  ['turn', 'edit', 'turn'],
  ['edit', 'turn', 'turn'],
  ['turn', 'turn', 'edit'],
];

const saidIn = ({ openedAs, turns, arrivals }: History): readonly Said[] => {
  let draft = openedAs === 'draft';
  const said: Said[] = [{ at: 0, draft, turned: false }];

  turns.forEach((turn, index) => {
    draft = turn === 'turn' ? !draft : draft;
    said.push({ at: index + 1, draft, turned: turn === 'turn' });
  });

  return arrivals.flatMap((each) => said[each] ?? []);
};

// The webhooks that no later one overtook.
const inTime = (said: readonly Said[]): readonly Said[] =>
  said.filter((each, index) =>
    said.slice(0, index).every((before) => before.at < each.at),
  );

interface Expected {
  readonly draft: boolean | null;
  readonly readyAt: number | null;
  readonly periods: readonly (readonly [number, number | null])[];
}

const model = (history: History): Expected => {
  const said = saidIn(history);
  const current = inTime(said);
  const [first] = said;

  // A turn says when it was ready even when it arrives late. Anything else says so only when it is news, and the
  // first word of one that is not a draft says it opened ready.
  const ready = said
    .filter((each) => !each.draft && (each.turned || current.includes(each)))
    .map((each) => (each === first && !each.turned ? 0 : each.at));

  // A period starts with the first word of a draft after one of ready. The draft it opened as is none, but
  // GitHub turning it back into one is.
  const starts = current.filter((each, index) => {
    const before = current.slice(0, index);
    const sinceReady = before.slice(
      before.map(({ draft }) => draft).lastIndexOf(false) + 1,
    );
    const wasReady = sinceReady.length < before.length;

    return (
      each.draft &&
      (wasReady
        ? sinceReady.length === 0
        : each.turned && sinceReady.every(({ turned }) => !turned))
    );
  });

  return {
    draft: current[current.length - 1]?.draft ?? null,
    readyAt: ready.length > 0 ? Math.min(...ready) : null,
    periods: starts.map(({ at }) => [
      at,
      current.find((each) => !each.draft && each.at > at)?.at ?? null,
    ]),
  };
};

const at = (second: number): Date =>
  new Date(OPENED_AT.getTime() + second * 1000);
const secondOf = (time: Date): number =>
  (time.getTime() - OPENED_AT.getTime()) / 1000;

oracleProperty({
  id: 'drafts',
  law: {
    statement:
      'Whatever webhooks arrive and in whatever order, a pull request is a draft if the latest of them says so. It was first ready at the earliest time a turn or a word that is news said so. Each time back as a draft runs from the word that it is one again to the next word that it is ready. What it announces last says the same, and a turn to ready sent again changes nothing.',
    authority:
      "src/contexts/github/domain/aggregates/pull-request.aggregate.spec.ts, 'readiness for review': 'takes the time GitHub marked the draft ready even when it arrives after a later change', 'keeps each period back as a draft after it was first ready', 'opens a period when the first it receives is GitHub turning it back into a draft', 'misses a period whose turn back into a draft arrives after a later word', 'keeps its periods when an earlier mark of ready arrives late'.",
    limits:
      'A turn back into a draft that arrives after a later word is missed, as those tests say. One heard of as a draft again only by a late word of ready counts from the next word on. Not two turns in one second.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.nextDraftPeriods',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.updateFrom',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.fromWebhook',
  ],
  histories: (['draft', 'ready'] as const).flatMap((openedAs) =>
    TURNS.flatMap((turns) =>
      orders([0, 1, 2, 3]).map((arrivals): History => ({
        openedAs,
        turns,
        arrivals,
      })),
    ),
  ),
  label: ({ openedAs, turns, arrivals }) =>
    `opened as ${openedAs}, ${turns.join(', ')}; arrive: ${arrivals.join(', ') || 'none'}`,
  model,
  driver: noting(async (history, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const sync = syncOver(pullRequests, NOW);

    const hear = (said: Said): Promise<void> =>
      sync.updateDetails(
        FROM,
        snapshotOf({
          draft: said.draft,
          updatedAt: at(said.at),
          markedReadyAt: said.turned && !said.draft ? at(said.at) : null,
          markedDraftAt: said.turned && said.draft ? at(said.at) : null,
        }),
      );

    for (const said of saidIn(history)) {
      await hear(said);
    }

    const { writes } = pullRequests;

    for (const said of saidIn(history)) {
      if (said.turned && !said.draft) {
        await hear(said);
      }
    }

    const read = (
      from:
        | {
            readonly readyForReviewAt: Date | null;
            readonly draftPeriods: readonly { from: Date; to: Date | null }[];
          }
        | null
        | undefined,
    ) => ({
      readyAt: from?.readyForReviewAt ? secondOf(from.readyForReviewAt) : null,
      periods: (from?.draftPeriods ?? []).map((each) => [
        secondOf(each.from),
        each.to ? secondOf(each.to) : null,
      ]),
    });
    const row = pullRequests.at(URL_7);
    const updates = pullRequests.events.filter(
      (each) => each instanceof PullRequestUpdated,
    );

    observe('stored', { draft: row?.draft ?? null, ...read(row) });
    observe('sent again', pullRequests.writes - writes);
    observe('announced', read(updates[updates.length - 1]?.updated));
  }),
  check: (_history, observations, { draft, ...expected }): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('stored', 'drafts', seen(observations, 'stored'), {
      draft,
      ...expected,
    }) ??
    differs('sent again', 'nothing new', seen(observations, 'sent again'), 0) ??
    differs(
      'announced',
      'what it announces',
      seen(observations, 'announced'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'a draft nobody turned it into',
      law: 'drafts',
      history: { enumerated: 1 },
      corrupt: saying('stored', { draft: false, readyAt: 0, periods: [] }),
    },
    {
      name: 'it is written again',
      law: 'nothing new',
      history: { enumerated: 1 },
      corrupt: saying('sent again', 1),
    },
    {
      name: 'it announces a period that never was',
      law: 'what it announces',
      history: { enumerated: 1 },
      corrupt: saying('announced', { readyAt: 0, periods: [[1, 2]] }),
    },
  ],
});
