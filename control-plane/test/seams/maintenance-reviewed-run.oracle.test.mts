// Whose work a review on GitHub is about: the run that wrote it, not the one that ran while it was said.
//
//   build changes the file, review commits nothing; a person comments on the file   // → build
//   build changes the file, a fix changes another; the comment is on the file       // → build
//   the same, but the comment is on the whole pull request                          // → the fix
//   the comment is on the commit that build ended at, said after the fix            // → build
import {
  producingRunOf,
  type ProducingRunCandidate,
  withoutRunReasonOf,
} from '@maintenance/domain/services/producing-run';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- Three runs of a task, and the review ----

const DID = [
  'worked elsewhere',
  'commits nothing',
  'commits nothing, and its start was not kept',
  'changes the parser',
  'changes the parser, and its start was not kept',
  'changes the docs',
  'changes the parser of another repository',
  'takes the last commit back',
] as const;

type Did = (typeof DID)[number];

const ABOUT = [
  'the parser',
  'the whole pull request',
  'a file no run changed',
] as const;

const SEEN_ON = ['no commit', 0, 1, 2, 'an unknown commit'] as const;

interface History {
  readonly runs: readonly Did[];
  readonly about: (typeof ABOUT)[number];
  // The commit the review was on: where that run ended.
  readonly on: (typeof SEEN_ON)[number];
  // How many of the runs were ordered before it was said.
  readonly ordered: number;
}

const HISTORIES: readonly History[] = DID.flatMap((first) =>
  DID.flatMap((second) =>
    DID.flatMap((third) =>
      ABOUT.flatMap((about) =>
        SEEN_ON.flatMap((on) =>
          ([first, second, third].includes('takes the last commit back')
            ? [0, 3]
            : [0, 1, 2, 3]
          ).map((ordered) => ({
            runs: [first, second, third],
            about,
            on,
            ordered,
          })),
        ),
      ),
    ),
  ),
);

// ---- The model ----

const looksAt = (did: Did): boolean =>
  did !== 'worked elsewhere' &&
  did !== 'changes the parser of another repository';

const COMMITS: ReadonlySet<Did> = new Set([
  'changes the parser',
  'changes the parser, and its start was not kept',
  'changes the docs',
]);

const NO_START: ReadonlySet<Did> = new Set([
  'commits nothing, and its start was not kept',
  'changes the parser, and its start was not kept',
]);

// The commit the repository is at once a run ended, 0 before any: each new one has the next number, and one taken back leaves the one before it.
const commitAfter = (runs: readonly Did[], run: number): number => {
  const line = [0];
  let made = 0;

  for (const did of runs.slice(0, run + 1)) {
    if (COMMITS.has(did)) {
      made += 1;
      line.push(made);
    } else if (did === 'takes the last commit back' && line.length > 1) {
      line.pop();
    }
  }

  return line[line.length - 1];
};

const expectedOf = ({
  runs,
  about,
  on,
  ordered,
}: History): { readonly run: number | null; readonly reason: string } => {
  const places = runs.map((_, at) => at);
  // The last run that left the repository at the commit the review was on.
  const reached =
    typeof on === 'number' && looksAt(runs[on])
      ? places
          .filter(
            (at) =>
              looksAt(runs[at]) &&
              commitAfter(runs, at) === commitAfter(runs, on),
          )
          .pop()
      : undefined;
  const upTo = reached === undefined ? ordered : reached + 1;
  // A run whose start was not kept is known to have committed only when an earlier one says where it started.
  const wrote = places.filter(
    (at) =>
      at < upTo &&
      commitAfter(runs, at) !== commitAfter(runs, at - 1) &&
      (!NO_START.has(runs[at]) || runs.slice(0, at).some(looksAt)),
  );
  const changedIt = wrote.filter(
    (at) =>
      about === 'the parser' &&
      runs[at] !== 'changes the docs' &&
      runs[at] !== 'takes the last commit back',
  );

  return {
    run: changedIt.pop() ?? wrote.pop() ?? null,
    reason:
      on === 'no commit' || reached !== undefined
        ? 'no-run-before'
        : 'unknown-commit',
  };
};

// ---- The driver ----

const API = Repository.of('acme/API');

const START = Date.parse('2026-12-24T10:00:00.000Z');

const minutesOn = (minutes: number): Date => new Date(START + minutes * 60_000);

const commitOf = (commits: number): string => `${commits}`.repeat(40);

const UNKNOWN = 'f'.repeat(40);

const CHANGED: Readonly<Partial<Record<Did, string>>> = {
  'changes the parser': 'api/src/parser.ts',
  'changes the parser, and its start was not kept': 'api/src/parser.ts',
  'changes the docs': 'api/docs/parser.md',
  'changes the parser of another repository': 'web/src/parser.ts',
};

const PATHS = {
  'the parser': 'src/parser.ts',
  'the whole pull request': null,
  'a file no run changed': 'parser.ts',
} as const;

const runsOf = (runs: readonly Did[]): readonly ProducingRunCandidate[] =>
  runs.map((did, at) => {
    const changed = CHANGED[did];
    const elsewhere = {
      folder: 'web',
      started: commitOf(7),
      ended: commitOf(8),
    };

    return {
      orderedAt: minutesOn(at * 10),
      heads: looksAt(did)
        ? [
            elsewhere,
            {
              folder: 'api',
              started: NO_START.has(did)
                ? null
                : commitOf(commitAfter(runs, at - 1)),
              ended: commitOf(commitAfter(runs, at)),
            },
          ]
        : [elsewhere],
      changed: changed === undefined ? [] : ['api/other.ts', changed],
      pullRequestWrites: [],
    };
  });

const headOf = (runs: readonly Did[], on: History['on']): string | null => {
  if (on === 'no commit') {
    return null;
  }

  return on === 'an unknown commit' || !looksAt(runs[on])
    ? UNKNOWN
    : commitOf(commitAfter(runs, on));
};

oracleProperty({
  id: 'maintenance-reviewed-run',
  law: {
    statement:
      'A review on GitHub counts against the last run that changed the file it names, and when none did, or it names none, against the last run that committed to that repository or took a commit back there. Only the runs up to the last one that ended at the commit it was on are looked at, whatever the clocks say; for a review without a commit, or on one no run ended at, those ordered before it was said. A run that committed nothing, or only in another repository, never takes it. When no run takes it, Spotlight says whether the commit was unknown or no run came before; it says neither of words on the task, which are about no commit.',
    authority:
      "producing-run.spec.ts: 'is the last run that changed the file, not the review run it was said during', 'stops at the commit the person reviewed', 'is the last run that committed when the correction is about the whole pull request or a file no run changed', 'leaves out runs ordered after the correction and runs in other repositories', 'takes a run that recorded no start as starting where the run before it ended', 'is none when no run committed', 'is the run that made the reviewed commit even when the review is stamped before every run (R11-P3-3)', 'goes by the runs’ own order when a later run ends on the reviewed commit too', 'goes by time only for a commit no run made' and 'names an unknown commit only when no run ended at it'.",
    limits:
      'Three runs, one after the other, each in one folder per repository. A run whose start was not kept, with no run before it in the repository, is not known to have committed, so it never takes a review. The text of the pull request is in the oracle maintenance-reviewed-text.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/producing-run.ts#producingRunOf',
    'src/contexts/maintenance/domain/services/producing-run.ts#committingIn',
    'src/contexts/maintenance/domain/services/producing-run.ts#runsUpTo',
    'src/contexts/maintenance/domain/services/producing-run.ts#reachedIn',
    'src/contexts/maintenance/domain/services/producing-run.ts#changedFile',
    'src/contexts/maintenance/domain/services/producing-run.ts#headIn',
    'src/contexts/maintenance/domain/services/producing-run.ts#sameFolder',
    'src/contexts/maintenance/domain/services/producing-run.ts#withoutRunReasonOf',
  ],
  histories: HISTORIES,
  label: ({ runs, about, on, ordered }) =>
    `${runs.join('; ')}; a review of ${about} on ${typeof on === 'number' ? `the commit run ${on + 1} ended at` : on}, after ${ordered} runs`,
  model: expectedOf,
  driver: noting(({ runs, about, on, ordered }, observe) => {
    const candidates = runsOf(runs);
    const work = {
      repository: API,
      path: PATHS[about],
      head: headOf(runs, on),
      // The next run is ordered at that very moment, so it is not one before.
      at: minutesOn(ordered * 10),
    };
    const run = producingRunOf(candidates, work);

    observe('run', run && candidates.indexOf(run));
    observe('reason', withoutRunReasonOf(candidates, work));
    observe('said on the task', withoutRunReasonOf(candidates, null));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'run',
      'the run that wrote what was reviewed',
      seen(observations, 'run'),
      expected.run,
    ) ??
    differs(
      'reason',
      'why no run takes it',
      seen(observations, 'reason'),
      expected.reason,
    ) ??
    differs(
      'said on the task',
      'words on the task wait for a run',
      seen(observations, 'said on the task'),
      null,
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
      name: 'a run that worked elsewhere takes it',
      law: 'the run that wrote what was reviewed',
      history: { enumerated: 0 },
      corrupt: saying('run', 0),
    },
  ],
});
