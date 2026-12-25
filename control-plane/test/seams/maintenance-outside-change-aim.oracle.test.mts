// Which patterns a change of a station's config holds up: only those that the search behind it was for.
//
//   the search of pattern A changed the config              // → A
//   A was linked to B when it asked                         // → A and B
//   B claims the pull request of the change as its fix      // → B as well
//   a person changed the config                             // → no pattern in particular
import { outsideChangeAimOf } from '@maintenance/domain/services/outside-change';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- Three patterns of a line, and the change ----

const FIXES = ['no pull request', 'this one', 'another one'] as const;

interface Follows {
  // It asked for the search that made the change.
  readonly asked: boolean;
  // The pull request it claims as its fix.
  readonly claims: (typeof FIXES)[number];
  // Both name the pattern after it.
  readonly linked: boolean;
  readonly searchedWithNext: boolean;
}

interface History {
  readonly first: Follows;
  readonly second: Follows;
  readonly lastAsked: boolean;
  readonly byPullRequest: boolean;
}

const EITHER = [false, true] as const;

const FOLLOWS: readonly Follows[] = EITHER.flatMap((asked) =>
  FIXES.flatMap((claims) =>
    EITHER.flatMap((linked) =>
      EITHER.map((searchedWithNext) => ({
        asked,
        claims,
        linked,
        searchedWithNext,
      })),
    ),
  ),
);

const HISTORIES: readonly History[] = FOLLOWS.flatMap((first) =>
  FOLLOWS.flatMap((second) =>
    EITHER.flatMap((lastAsked) =>
      EITHER.map((byPullRequest) => ({
        first,
        second,
        lastAsked,
        byPullRequest,
      })),
    ),
  ),
);

// ---- The model ----

const expectedOf = ({
  first,
  second,
  lastAsked,
  byPullRequest,
}: History): readonly string[] | null => {
  const isFor = ({ asked, claims }: Follows): boolean =>
    asked || (byPullRequest && claims === 'this one');
  const leads = ({ linked, searchedWithNext }: Follows): boolean =>
    linked || searchedWithNext;
  const held = [
    isFor(first) ? ['first'] : [],
    isFor(second) || (isFor(first) && leads(first)) ? ['second'] : [],
    lastAsked || (isFor(second) && leads(second)) ? ['third'] : [],
  ].flat();

  return held.length > 0 ? held : null;
};

// ---- The driver ----

const CHANGE = PullRequestUrl.of('https://github.com/acme/config/pull/7');
const OTHER = PullRequestUrl.of('https://github.com/acme/config/pull/8');

const NAMES = ['first', 'second', 'third'] as const;

const aimOf = ({
  first,
  second,
  lastAsked,
  byPullRequest,
}: History): readonly string[] | null => {
  const last: Follows = {
    asked: lastAsked,
    claims: 'no pull request',
    linked: false,
    searchedWithNext: false,
  };
  const patterns = [first, second, last].map((each, at) => {
    const next = PatternId.of(NAMES[Math.min(at + 1, 2)]);

    return {
      id: PatternId.of(NAMES[at]),
      searchFix:
        each.claims === 'no pull request'
          ? null
          : { pullRequest: each.claims === 'this one' ? CHANGE : OTHER },
      link: each.linked ? { to: next } : null,
      searchedWith: each.searchedWithNext ? next : null,
    };
  });
  const aim = outsideChangeAimOf(
    [first, second, last].flatMap((each, at) =>
      each.asked ? [PatternId.of(NAMES[at])] : [],
    ),
    byPullRequest ? CHANGE : null,
    patterns,
  );

  // In the order of the patterns, with every double.
  return (
    aim &&
    NAMES.flatMap((name) =>
      aim.flatMap((each) => (each.value === name ? [name] : [])),
    )
  );
};

const wordsOf = (follows: Follows): string =>
  [
    follows.asked ? 'asked' : 'did not ask',
    `claims ${follows.claims}`,
    ...(follows.linked ? ['linked to the next'] : []),
    ...(follows.searchedWithNext ? ['went to the search of the next'] : []),
  ].join(', ');

oracleProperty({
  id: 'maintenance-outside-change-aim',
  law: {
    statement:
      'A change of a station’s config that a search made holds up the patterns that asked for the search, those that claim its pull request as their fix, and each pattern that one of these is linked to or went to the search of, each once. Every other pattern keeps its own search. A change that no pattern asked for or claims, as a person’s, is not for any pattern in particular.',
    authority:
      "outsideChangeAimOf: 'Only these take it as an outside change; the other patterns of the station keep their own searches (R11-P1-102)'. outside-change.spec.ts: 'is the patterns that asked the search or claim its pull request, with the pattern they are linked to' and 'is none for a change no pattern asked for or claims, as a person’s'.",
    limits:
      'Three patterns, each linked at most to the next. The pattern that a held one leads to is held, but not the one that that one leads to. How long a pattern waits is in the oracle maintenance-outside-change-waits.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/outside-change.ts#outsideChangeAimOf',
  ],
  histories: HISTORIES,
  label: ({ first, second, lastAsked, byPullRequest }) =>
    `the first ${wordsOf(first)}; the second ${wordsOf(second)}; the third ${lastAsked ? 'asked' : 'did not ask'}; ${byPullRequest ? 'by a pull request' : 'without a pull request'}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('held', aimOf(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'held',
      'only the patterns the change is for',
      seen(observations, 'held'),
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
      name: 'a change for no pattern holds one up',
      law: 'only the patterns the change is for',
      history: { enumerated: 0 },
      corrupt: saying('held', ['first']),
    },
  ],
});
