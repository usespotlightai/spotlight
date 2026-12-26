// What Spotlight says under a run's note that claims its work landed, held against the pull requests of the task.
//
//   "PR #5 merged.", while #5 is open                // → Spotlight sees it open
//   "PR #5 merged.", and api#5 did, but docs#5 not   // → nothing: it may mean the one that merged
import { runJournalReadings } from '@runs/application/ports/run-journal-readings.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import { ClaimEvidence } from '@work/application/services/claim-evidence.service';
import { opened } from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { Handover } from '@work/domain/value-objects/handover.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';

import { noting, orders, saying, seen, sequences } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 11, 26, hour));

const PULL_REQUESTS = {
  'api#5': PullRequestUrl.of('https://github.com/acme/api/pull/5'),
  'docs#5': PullRequestUrl.of('https://github.com/acme/docs/pull/5'),
  'api#6': PullRequestUrl.of('https://github.com/acme/api/pull/6'),
} as const;

type Name = keyof typeof PULL_REQUESTS;

type State = 'open' | 'merged' | 'closed';

// What the task heard of one pull request, in the order it heard it. A close is recorded on the task, and it is told
// to the line as a happening, each in its own time.
const HEARD = {
  'its close is recorded': {
    hear: (owned: OwnedPullRequest, hour: number) =>
      owned.closed(at(hour), false),
    leaves: 'closed',
  },
  'its merge is recorded': {
    hear: (owned: OwnedPullRequest, hour: number) =>
      owned.closed(at(hour), true),
    leaves: 'merged',
  },
  'its close is told to the line': {
    hear: (owned: OwnedPullRequest, hour: number) =>
      owned.routedClose({ merged: false, at: at(hour) }),
    leaves: 'closed',
  },
  'its merge is told to the line': {
    hear: (owned: OwnedPullRequest, hour: number) =>
      owned.routedClose({ merged: true, at: at(hour) }),
    leaves: 'merged',
  },
  'it reopens': {
    hear: (owned: OwnedPullRequest, hour: number) => owned.reopened(at(hour)),
    leaves: 'open',
  },
} as const;

type Heard = keyof typeof HEARD;

const HEARD_NAMES = [
  'its close is recorded',
  'its merge is recorded',
  'its close is told to the line',
  'its merge is told to the line',
  'it reopens',
] as const satisfies readonly Heard[];

interface Owned {
  readonly name: Name;
  readonly heard: readonly Heard[];
}

// A merged pull request stays merged; otherwise the last thing heard says how it is.
const stateOf = ({ heard }: Owned): State =>
  heard.reduce<State>(
    (state, each) => (state === 'merged' ? state : HEARD[each].leaves),
    'open',
  );

interface Note {
  readonly says: string;
  readonly claims: 'merged' | 'closed' | null;
  // The pull requests it can mean by each one it names. One that names none speaks of all of the task's.
  readonly names?: readonly (readonly Name[])[];
  // It names one that is not the task's, so it can say the state of that one.
  readonly another?: true;
}

const FIVE: readonly Name[] = ['api#5', 'docs#5'];

const NOTES = {
  'the task merged': { says: 'Task complete and merged.', claims: 'merged' },
  '#5 merged': { says: 'PR #5 merged.', claims: 'merged', names: [FIVE] },
  '#5 closed': {
    says: 'Closed PR #5 as a duplicate.',
    claims: 'closed',
    names: [FIVE],
  },
  'the pull requests closed': { says: 'Both PRs closed.', claims: 'closed' },
  'api#5 merged': {
    says: 'PR acme/api#5 merged into main.',
    claims: 'merged',
    names: [['api#5']],
  },
  'docs#5 merged, by its link': {
    says: 'Merged https://github.com/Acme/docs/pull/5',
    claims: 'merged',
    names: [['docs#5']],
  },
  '#5 and #6 merged': {
    says: 'PRs #5 and #6 merged.',
    claims: 'merged',
    names: [FIVE, ['api#6']],
  },
  'another merged': {
    says: 'PR #5 builds on #9, which was merged.',
    claims: 'merged',
    another: true,
  },
  'a merge to come': { says: 'PR #5 will be merged.', claims: null },
  'a merge in code': {
    says: 'Added a `merged` flag to the PR model.',
    claims: null,
  },
  'the base merged in': {
    says: 'Merged main into the branch of PR #5.',
    claims: null,
  },
} as const satisfies Record<string, Note>;

type NoteName = keyof typeof NOTES;

const NOTE_NAMES: readonly NoteName[] = [
  'the task merged',
  '#5 merged',
  '#5 closed',
  'the pull requests closed',
  'api#5 merged',
  'docs#5 merged, by its link',
  '#5 and #6 merged',
  'another merged',
  'a merge to come',
  'a merge in code',
  'the base merged in',
];

const noteOf = (name: NoteName): Note => NOTES[name];

// The number, with its repository where another of the task's has the same one.
const calledAmong = (name: Name, owned: readonly Owned[]): string => {
  const number = name.slice(name.indexOf('#'));
  const alike = owned.filter((each) => each.name.endsWith(number));

  return alike.length > 1 ? `acme/${name}` : number;
};

const ownedOf = ({ name, heard }: Owned): OwnedPullRequest =>
  heard.reduce(
    (owned, each, index) => HEARD[each].hear(owned, 10 + index),
    OwnedPullRequest.of(PULL_REQUESTS[name], at(9)),
  );

const evidenceOf = (): ClaimEvidence =>
  new ClaimEvidence(
    partial<RunJournalReaderPort>({ attemptsOfRun: async () => [] }),
    runJournalReadings(),
  );

const ONE_FACT: readonly (readonly Heard[])[] = [
  [],
  ['its merge is recorded'],
  ['its close is recorded'],
];

// Every choice of the task's pull requests, each in every state.
const TASKS: readonly (readonly Owned[])[] = [
  ...orders<Name>(['api#5', 'docs#5', 'api#6']).flatMap((names) =>
    names.reduce<readonly (readonly Owned[])[]>(
      (tasks, name) =>
        tasks.flatMap((task) =>
          ONE_FACT.map((heard) => [...task, { name, heard }]),
        ),
      [[]],
    ),
  ),
  // Nothing but the same merge follows a merge on GitHub.
  ...sequences(HEARD_NAMES, 3)
    .filter((heard) =>
      heard.every(
        (each, index) =>
          index === 0 ||
          HEARD[heard[index - 1]].leaves !== 'merged' ||
          HEARD[each].leaves === 'merged',
      ),
    )
    .map((heard) => [{ name: 'api#5', heard } as const]),
];

oracleProperty({
  id: 'work-claimed-pull-requests',
  law: {
    statement:
      'Under a hand-over note that says a pull request of the task is merged or closed, Spotlight says which ones it sees otherwise, each once. A pull request is as the last thing the task heard of it says, whether that was recorded or told to the line, and a merge is for good. A note that names none is wrong only where none of the task’s is so. One that names a number is wrong only where none of the task’s with that number is so. A note that also names a pull request the task does not have says nothing of the task’s, and neither does one about a merge to come, in code, or of the base.',
    authority:
      "claimed-checks.ts, at misstatedPullRequests: 'merged while open or closed unmerged, or closed while open. A claim naming no pull request is of all the task's; one naming any other is of none of them', and at KnownPullRequest: 'as Spotlight last saw it on GitHub'. claimed-checks.spec.ts: 'flags a merge the task’s pull request did not have', 'takes a claim Spotlight saw hold, or cannot check', 'leaves a pull request of another repository to that one', 'flags a close of a pull request that is open' and 'reads no claim in a merge to come, a merged base or a closed issue'. owned-pull-request.vo.ts, at lastClose: 'Its last close, as far as it is known: recorded, or told by a happening, or both', and at reopened: 'A merge is always the last'. That a number two pull requests have can mean either of them, and that Spotlight then writes the repository in front of it, is the code's own.",
    limits:
      'Up to three pull requests in every order, each open, merged or closed, or one that heard up to three things, in the order they happened; other orders are in work-task-pull-requests. The other ways to word a claim are in claimed-checks.spec.ts. A note that closes one pull request and names the one that takes its place is not judged.',
  },
  owns: [
    'src/contexts/work/domain/services/claimed-checks.ts#misstatedPullRequests',
    'src/contexts/work/domain/services/claimed-checks.ts#stateClaimsIn',
    'src/contexts/work/domain/services/claimed-checks.ts#isNamed',
    'src/contexts/work/domain/services/claimed-checks.ts#labelOf',
    'src/contexts/work/application/services/claim-evidence.service.ts#ClaimEvidence.unbackedIn',
  ],
  histories: TASKS.flatMap((owned) =>
    NOTE_NAMES.map((note) => ({ owned, note })),
  ),
  label: ({ owned, note }) =>
    `${owned.map(({ name, heard }) => `${name} (${heard.join(', then ') || 'open'})`).join(' and ') || 'no pull request'}; the note says ${note}`,
  resolve: (history) => history,
  model: ({ owned, note }) => {
    const { claims, names, another } = noteOf(note);

    if (claims === null || another) {
      return [];
    }

    // One that the task does not have is another's, and so is the whole claim.
    if (
      names?.some((some) => !owned.some((each) => some.includes(each.name)))
    ) {
      return [];
    }

    const isSo = (each: Owned): boolean =>
      claims === 'merged'
        ? stateOf(each) === 'merged'
        : stateOf(each) !== 'open';
    const wrong = (names ?? [owned.map((each) => each.name)]).flatMap(
      (some) => {
        const meant = owned.filter((each) => some.includes(each.name));

        return meant.some(isSo) ? [] : meant;
      },
    );

    return wrong.map((each) => ({
      claim: claims,
      why: 'pull-request-state',
      pullRequest: calledAmong(each.name, owned),
      seen: stateOf(each) === 'open' ? 'open' : 'closed',
    }));
  },
  driver: noting(async ({ owned, note }, observe) => {
    const task = Task.rehydrate({
      ...opened('implementation'),
      ownedPullRequests: owned.map(ownedOf),
    });

    observe(
      'misstated',
      await evidenceOf().unbackedIn(
        RunId.of('run_1'),
        Handover.of({ next: 'code-review', note: noteOf(note).says }),
        task,
        null,
      ),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'misstated',
      'each pull request the note is wrong about',
      seen(observations, 'misstated'),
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
      name: 'something is said of a task with no pull request',
      law: 'each pull request the note is wrong about',
      history: { enumerated: 0 },
      corrupt: saying('misstated', 'something'),
    },
  ],
});
