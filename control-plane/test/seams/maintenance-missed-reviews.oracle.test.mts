// Which reviews Spotlight records later, when the word of them from GitHub never came.
//
//   a review asks for changes, Spotlight never hears of it      // → the first pass an hour later records it
//   Spotlight heard of it                                       // → no pass reads it again
//   GitHub answers nothing at that pass                         // → the next pass tries again
//   a review of long ago turns up, before where the passes got  // → it stays missed
import { RecordMissedReviews } from '@maintenance/application/services/record-missed-reviews.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What happens, one thing each forty minutes ----

const STEPS = [
  'a review comes, and Spotlight hears of it',
  'a review comes, and Spotlight does not hear of it',
  'a review of three hours ago turns up',
  'a review of an app turns up',
  'a pass',
  'a pass while GitHub answers nothing',
] as const;

type Step = (typeof STEPS)[number];

type History = readonly Step[];

const HISTORIES: readonly History[] = sequences(STEPS, 5);

interface Pass {
  readonly recorded: number;
  readonly failed: number;
}

interface Expected {
  // The reviews kept in the end, by the place of the step that brought them.
  readonly kept: readonly number[];
  // Those read on GitHub, in order.
  readonly read: readonly number[];
  readonly passes: readonly Pass[];
}

// ---- The model, in minutes ----

const EACH = 40;

const HOUR = 60;

const timeOf = (step: Step, at: number): number =>
  at * EACH - (step === 'a review of three hours ago turns up' ? 3 * HOUR : 0);

const expectedOf = (history: History): Expected => {
  const kept: number[] = [];
  const read: number[] = [];
  const passes: Pass[] = [];
  let done = -Infinity;

  for (const [at, step] of history.entries()) {
    if (step === 'a review comes, and Spotlight hears of it') {
      kept.push(at);
    }

    if (step !== 'a pass' && step !== 'a pass while GitHub answers nothing') {
      continue;
    }

    const until = at * EACH - HOUR;
    const missed = history.slice(0, at).flatMap((each, place) => {
      const when = timeOf(each, place);

      return each.startsWith('a review') &&
        !kept.includes(place) &&
        when < until &&
        when > done - HOUR
        ? [place]
        : [];
    });
    // An app's review corrects nothing.
    const people = missed.filter(
      (place) => history[place] !== 'a review of an app turns up',
    );

    read.push(...missed);

    if (step === 'a pass') {
      kept.push(...people);
      done = until;
      passes.push({ recorded: people.length, failed: 0 });
    } else {
      done = missed.length === 0 ? until : done;
      passes.push({ recorded: 0, failed: missed.length });
    }
  }

  return { kept: kept.sort((a, b) => a - b), read, passes };
};

// ---- The driver ----

const START = Date.parse('2026-12-24T10:00:00.000Z');

const WORKSPACE = WorkspaceId.of('ws_1');

const instantOf = (minutes: number): Date => new Date(START + minutes * 60_000);

const passed = async (history: History): Promise<Expected> => {
  const onRecord: { reviewId: number; at: Date }[] = [];
  const kept = new Set<string>();
  const read: number[] = [];
  const passes: Pass[] = [];
  let down = false;
  let minutes = 0;
  let through: Date | null = null;

  const missed = new RecordMissedReviews(
    {
      requestingChangesBetween: async (after, before) =>
        onRecord
          .filter((each) => each.at < before && (!after || each.at > after))
          .map((each) => ({
            ...each,
            workspaceId: WORKSPACE,
            pullRequest: 'https://github.com/acme/api/pull/7',
          })),
      read: async (review) => {
        read.push(review.reviewId);

        if (down) {
          throw new Error('GitHub answers nothing');
        }

        return {
          ...review,
          state: 'changes-requested',
          body: 'Use the shared date helper',
          byBot: history[review.reviewId] === 'a review of an app turns up',
          outside: false,
          commitId: null,
          submittedAt: review.at,
        };
      },
    },
    {
      withKeyIn: async (_, key) =>
        kept.has(key) ? [partial<Correction>({})] : [],
    },
    { keptIn: async () => false },
    {
      reviewed: async (review) => {
        kept.add(`review:${review.reviewId}`);
      },
    },
    { reviewRecorded: async () => {} },
    {
      through: async () => through,
      advance: async (to) => {
        through = to;
      },
    },
    { now: () => instantOf(minutes) },
    partial<LoggerPort>({ info: () => {}, warn: () => {} }),
  );

  for (const [at, step] of history.entries()) {
    minutes = at * EACH;

    if (step === 'a pass' || step === 'a pass while GitHub answers nothing') {
      down = step !== 'a pass';
      passes.push(await missed.recordMissed());
    } else {
      onRecord.push({ reviewId: at, at: instantOf(timeOf(step, at)) });

      if (step === 'a review comes, and Spotlight hears of it') {
        kept.add(`review:${at}`);
      }
    }
  }

  return {
    kept: [...kept]
      .map((key) => Number(key.split(':')[1]))
      .sort((a, b) => a - b),
    read,
    passes,
  };
};

oracleProperty({
  id: 'maintenance-missed-reviews',
  law: {
    statement:
      'A review that asks for changes and that Spotlight did not hear of is recorded once, by the first pass that is more than an hour later and that GitHub answers. A pass reads no review on GitHub that is kept already, says how many it recorded and how many it could not, and marks how far it got only when it failed on none. A later pass begins an hour before that mark, so a review that turns up later, from before that, stays missed. A review of an app is not recorded.',
    authority:
      "record-missed-reviews.service.spec.ts: 'marks how far a clean pass got, so the next start reads only reviews after it, less the overlap', 'leaves the mark where it was after a pass a review failed', 'records each review once when it runs again', 'counts a review GitHub would not give as failed, so the worker tries again' and 'does not read again a review already recorded or kept without a run'.",
    limits:
      'At most five steps of forty minutes. At a pass GitHub answers for all reviews or for none. No review was kept without a run before; that such a one is not read again is in the unit tests. How a review is recorded, on which run, is in record-corrections.service.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/application/services/record-missed-reviews.service.ts#RecordMissedReviews.recordMissed',
    'src/contexts/maintenance/application/services/record-missed-reviews.service.ts#RecordMissedReviews.record',
    'src/contexts/maintenance/application/services/record-missed-reviews.service.ts#RecordMissedReviews.known',
  ],
  histories: HISTORIES,
  label: (history) => history.join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('reviews', await passed(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'reviews',
      'each missed review once, by the first pass that can',
      seen(observations, 'reviews'),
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
      name: 'a review that nobody gave is kept',
      law: 'each missed review once, by the first pass that can',
      history: { enumerated: 0 },
      corrupt: saying('reviews', { kept: [0], read: [], passes: [] }),
    },
  ],
});
