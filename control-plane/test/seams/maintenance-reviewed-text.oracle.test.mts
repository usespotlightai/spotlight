// Whose work a review of the pull request's title and description is about: the run that wrote them.
//
//   build opens the pull request, a fix changes code; "the title says nothing"   // → build
//   a later run rewrites the title before the review                             // → that run
//   the comment is on a file, or its pattern is about the change                 // → who wrote the change
import {
  countedRunOf,
  pullRequestWriterOfCorrection,
  runOfConcern,
  type ProducingRunCandidate,
} from '@maintenance/domain/services/producing-run';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import type { PatternConcern } from '@maintenance/domain/value-objects/pattern-concern';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- Two runs that may write the text, and what is said ----

const NAMED = [
  'no repository',
  'acme/api',
  'ACME/API',
  'api',
  'other/api',
  'web',
] as const;

interface Write {
  readonly named: (typeof NAMED)[number];
  // Minutes after the first; the review comes at the third.
  readonly minute: number;
}

const WRITES: readonly (Write | null)[] = [
  null,
  ...NAMED.flatMap((named) => [1, 2, 3].map((minute) => ({ named, minute }))),
];

const ON = ['the pull request', 'a file', 'the task'] as const;

const CONCERNS: readonly (readonly PatternConcern[])[] = [
  [],
  ['change'],
  ['pull-request'],
  ['pull-request', 'change'],
  ['pull-request', 'pull-request'],
];

interface History {
  readonly writes: readonly (Write | null)[];
  readonly on: (typeof ON)[number];
  readonly source: CorrectionSource;
  // What each pattern it is in is about.
  readonly concerns: readonly PatternConcern[];
}

const SOURCES: readonly CorrectionSource[] = ['review-comment', 'push'];

const HISTORIES: readonly History[] = WRITES.flatMap((first) =>
  WRITES.flatMap((second) =>
    ON.flatMap((on) =>
      SOURCES.flatMap((source) =>
        CONCERNS.map((concerns) => ({
          writes: [first, second],
          on,
          source,
          concerns,
        })),
      ),
    ),
  ),
);

interface Expected {
  // The run that wrote the text, by its place.
  readonly writer: number | null;
  readonly counted: string;
  readonly inPattern: readonly string[];
}

// ---- The model ----

const OF_THIS_ONE: ReadonlySet<string> = new Set([
  'no repository',
  'acme/api',
  'ACME/API',
  'api',
]);

const expectedOf = ({ writes, on, source, concerns }: History): Expected => {
  const [first, second] = writes.map((each) =>
    each && on !== 'the task' && each.minute < 3 && OF_THIS_ONE.has(each.named)
      ? each.minute
      : 0,
  );
  const latest = second > 0 && second >= first ? 1 : 0;
  const writer = first + second === 0 ? null : latest;
  // Only a review of the whole pull request can be about its text.
  const aboutText = (concern: PatternConcern): boolean =>
    writer !== null &&
    on === 'the pull request' &&
    source === 'review-comment' &&
    concern === 'pull-request';
  const inPattern = concerns.map((each) =>
    aboutText(each) ? `writer ${writer}` : 'who wrote the change',
  );

  return {
    writer,
    inPattern,
    counted:
      new Set(inPattern).size === 1 ? inPattern[0] : 'who wrote the change',
  };
};

// ---- The driver ----

const minuteOf = (minute: number): Date =>
  new Date(Date.UTC(2026, 11, 24, 10, minute));

const placeOf = (on: History['on']): CorrectionPlace | null => {
  const repository = Repository.of('acme/api');

  switch (on) {
    case 'the pull request':
      return CorrectionPlace.of({ repository });
    case 'a file':
      return CorrectionPlace.of({ repository, path: 'src/parser.ts' });
    case 'the task':
      return null;
  }
};

const runsOf = (
  writes: readonly (Write | null)[],
): readonly ProducingRunCandidate[] =>
  writes.map((each) => ({
    orderedAt: minuteOf(0),
    heads: [],
    changed: [],
    pullRequestWrites: each
      ? [
          {
            repository: each.named === 'no repository' ? null : each.named,
            at: minuteOf(each.minute),
          },
        ]
      : [],
  }));

oracleProperty({
  id: 'maintenance-reviewed-text',
  law: {
    statement:
      'A review of a whole pull request, in a pattern about the pull request’s text, counts against the run that last opened it or rewrote its title and description before the review; of two at the same moment, the later run. A write that names no repository, or only its name, is taken as one to this repository; one that names another owner or another repository is not. Everything else counts against the run that wrote the change: a comment on a file, a person’s push, a pattern about the change, and a pull request whose text no run wrote. The correction itself moves to the writer only when every pattern it is in is about the text.',
    authority:
      "producing-run.spec.ts: 'is the run that last opened or retitled the pull request of the repository before the correction', 'takes a write that names the owner only for that repository', 'counts a review of the whole pull request against it only in a pattern about the pull request’s text' and 'moves a correction itself only when every pattern it is in is about the pull request’s text'. That the later run takes it when two wrote at the same moment is the code’s own.",
    limits:
      'Two runs with at most one write each. Which run wrote the change is in the oracle maintenance-reviewed-run, and what a pattern is about is the grouping’s to say.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/producing-run.ts#pullRequestWriterOf',
    'src/contexts/maintenance/domain/services/producing-run.ts#pullRequestWriterOfCorrection',
    'src/contexts/maintenance/domain/services/producing-run.ts#writesTo',
    'src/contexts/maintenance/domain/services/producing-run.ts#countsAgainstPullRequestText',
    'src/contexts/maintenance/domain/services/producing-run.ts#runOfConcern',
    'src/contexts/maintenance/domain/services/producing-run.ts#countedRunOf',
  ],
  histories: HISTORIES,
  label: ({ writes, on, source, concerns }) =>
    `${writes.map((each) => (each ? `writes to ${each.named} at ${each.minute}` : 'writes nothing')).join('; ')}; ${source} on ${on}; patterns about ${concerns.join(' and ')}`,
  model: expectedOf,
  driver: noting(({ writes, on, source, concerns }, observe) => {
    const runs = runsOf(writes);
    const said = { source, place: placeOf(on), at: minuteOf(3) };
    const writer = pullRequestWriterOfCorrection(runs, said);
    const either = {
      change: 'who wrote the change',
      pullRequest: writer && `writer ${runs.indexOf(writer)}`,
    };

    observe('writer', writer && runs.indexOf(writer));
    observe('counted', countedRunOf(concerns, said, either));
    observe(
      'in pattern',
      concerns.map((each) => runOfConcern(each, said, either)),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'writer',
      'the run that last wrote the text',
      seen(observations, 'writer'),
      expected.writer,
    ) ??
    differs(
      'counted',
      'the run the correction counts against',
      seen(observations, 'counted'),
      expected.counted,
    ) ??
    differs(
      'in pattern',
      'the run it counts against in each pattern',
      seen(observations, 'in pattern'),
      expected.inPattern,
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
      name: 'a run that wrote no text wrote it',
      law: 'the run that last wrote the text',
      history: { enumerated: 0 },
      corrupt: saying('writer', 1),
    },
  ],
});
