// What a station search that ended adds to the lessons of its station, and what of it the next proposer may read.
//
//   its candidate was held out, and no better         // → a lesson no proposer sees
//   its change merged                                 // → a fact, not yet a verdict
//   the merge was reverted, as runs got slower        // → it hurt
//   the merge was reverted for another reason         // → confounded
//   its canary passed                                 // → it helped
import { lessonRecordsOf } from '@maintenance/domain/services/lesson-rules';
import type {
  CandidateStage,
  LessonChange,
  SearchOutcome,
} from '@maintenance/domain/value-objects/search-outcome';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- How a search ended ----

const STAGES = [
  'screened-out',
  'gate-failed',
  'gate-regressed',
  'not-picked',
  'picked',
] as const satisfies readonly CandidateStage[];

const REVERTS = {
  'was not reverted': null,
  'was reverted as runs got slower': 'Runs got 20% slower.',
  'was reverted for a new release': 'We move to another release.',
  'was reverted without a word': null,
} as const;

type Revert = keyof typeof REVERTS;

const REVERTED = [
  'was not reverted',
  'was reverted as runs got slower',
  'was reverted for a new release',
  'was reverted without a word',
] as const satisfies readonly Revert[];

type PullRequest =
  | { readonly state: 'none' | 'open' | 'closed' }
  | {
      readonly state: 'merged';
      readonly route: 'canary' | 'unused-removal' | 'person' | null;
      readonly afterwards: Revert;
    };

const PULL_REQUESTS: readonly PullRequest[] = [
  { state: 'none' },
  { state: 'open' },
  { state: 'closed' },
  ...(['canary', 'unused-removal', 'person', null] as const).flatMap((route) =>
    REVERTED.map((afterwards) => ({
      state: 'merged' as const,
      route,
      afterwards,
    })),
  ),
];

const CANARIES = [
  'none',
  'passed',
  'likely passed',
  'worse',
  'inconclusive',
  'other',
] as const;

interface History {
  readonly showsIt: boolean;
  readonly stage: CandidateStage;
  readonly pullRequest: PullRequest;
  readonly canary: (typeof CANARIES)[number];
  // Whether Spotlight still knows the candidate that the pull request and the canary are about.
  readonly known: boolean;
}

const HISTORIES: readonly History[] = [true, false].flatMap((showsIt) =>
  STAGES.flatMap((stage) =>
    PULL_REQUESTS.flatMap((pullRequest) =>
      CANARIES.flatMap((canary) =>
        [true, false].map((known) => ({
          showsIt,
          stage,
          pullRequest,
          canary,
          known,
        })),
      ),
    ),
  ),
);

// ---- The model ----

interface Lesson {
  readonly from: string;
  readonly about: string;
  readonly says: string;
  readonly toProposers: boolean;
  readonly on: number;
}

const expectedOf = (history: History): readonly Lesson[] => {
  const { showsIt, stage, pullRequest, canary, known } = history;
  const lessons: Lesson[] = [];

  if (!showsIt) {
    lessons.push({
      from: 'seed',
      about: 'the pattern',
      says: 'inconclusive',
      toProposers: true,
      on: 1,
    });
  }

  lessons.push({
    from:
      stage === 'screened-out'
        ? 'screen'
        : stage === 'picked'
          ? 'pick'
          : 'gate',
    about: 'the change',
    says:
      stage === 'picked'
        ? 'helped'
        : stage === 'gate-regressed'
          ? 'hurt'
          : 'inconclusive',
    // The screen ran on tasks the proposers saw anyway.
    toProposers: stage === 'screened-out',
    on: 1,
  });

  if (!known) {
    return lessons;
  }

  const live = { about: 'the change', toProposers: true };

  if (pullRequest.state === 'closed') {
    lessons.push({ ...live, from: 'pull-request', says: 'nothing yet', on: 2 });
  }

  if (pullRequest.state === 'merged') {
    lessons.push({
      ...live,
      from: 'merge',
      says: pullRequest.route === 'unused-removal' ? 'helped' : 'nothing yet',
      on: 2,
    });

    if (pullRequest.afterwards !== 'was not reverted') {
      lessons.push({
        ...live,
        from: 'revert',
        says:
          pullRequest.afterwards === 'was reverted as runs got slower'
            ? 'hurt'
            : 'confounded',
        on: 3,
      });
    }
  }

  const said = {
    none: null,
    other: null,
    passed: 'helped, high',
    'likely passed': 'helped, medium',
    worse: 'hurt, high',
    inconclusive: 'inconclusive, medium',
  }[canary];

  if (said !== null) {
    lessons.push({ ...live, from: 'canary', says: said, on: 4 });
  }

  return lessons;
};

// ---- The driver ----

const START = Date.parse('2026-12-01T00:00:00.000Z');

const DAY_MS = 86_400_000;

const on = (day: number): Date => new Date(START + day * DAY_MS);

const CHANGE: LessonChange = {
  candidateId: 'candidate_1',
  hypothesis: 'The prompt asks for the same check twice',
  diff: [
    { part: 'prompt', name: null, kind: 'changed', was: 'Twice', now: 'Once' },
  ],
};

const outcomeOf = (history: History): SearchOutcome => {
  const { showsIt, stage, pullRequest, canary, known } = history;
  const candidateId = known ? CHANGE.candidateId : 'candidate_gone';
  const afterwards =
    pullRequest.state === 'merged' ? pullRequest.afterwards : null;

  return {
    searchId: 'search_1',
    stationId: StationId.of('station_build'),
    patternIds: [],
    endedAt: on(1),
    notReplayProvable: showsIt ? null : 'No replayed run showed the pattern.',
    candidates: [{ change: CHANGE, stage }],
    pullRequest:
      pullRequest.state === 'none'
        ? null
        : {
            candidateId,
            ref: 'https://github.com/acme/config/pull/7',
            state: pullRequest.state,
            reason: null,
            at: on(2),
            revert:
              afterwards === null || afterwards === 'was not reverted'
                ? null
                : { at: on(3), by: null, reason: REVERTS[afterwards] },
            canaryRoute:
              pullRequest.state === 'merged' ? pullRequest.route : null,
          },
    canary:
      canary === 'none'
        ? null
        : {
            id: 'canary_1',
            candidateId,
            result: canary === 'likely passed' ? 'passed' : canary,
            confidence:
              canary === 'other'
                ? null
                : canary === 'likely passed' || canary === 'inconclusive'
                  ? 'medium'
                  : 'high',
            at: on(4),
          },
  };
};

const learned = (history: History): readonly Lesson[] =>
  lessonRecordsOf(outcomeOf(history)).map(({ change, evidence }) => ({
    from: evidence.source,
    about: change === CHANGE ? 'the change' : 'the pattern',
    says: [evidence.finding ?? 'nothing yet', evidence.confidence]
      .filter((each) => each !== undefined)
      .join(', '),
    toProposers: evidence.proposerVisible,
    on: (evidence.at.getTime() - START) / DAY_MS,
  }));

oracleProperty({
  id: 'maintenance-lesson-records',
  law: {
    statement:
      'A station search that ended adds one lesson for each thing it showed: that its replays did not show the pattern, how far each candidate got, whether its change merged or closed, a revert, and its canary. What the held-out tasks said, and which candidate was picked, no proposer reads. A merge says nothing yet, unless it only removed a skill no run used. A revert says that the change hurt only when its reason names a harm, else it is confounded. A pull request that is still open says nothing, nor does a change Spotlight no longer knows.',
    authority:
      "lesson-rules.spec.ts: 'records a seed that does not reproduce the failure as a lesson on the pattern itself', 'records the screen as inconclusive, and keeps every gate result and the pick from proposers', 'notes why a person declined the pull request, and nothing while it is open', 'records an unused skill’s removal merged without a canary as helped, and notes a person’s merge without one (DOP-16)', 'counts a revert against the change only when its reason names the change’s effect' and 'reads a canary at its own confidence: a strict pass helped/high, a likely pass helped/medium, an unclear end inconclusive/medium, harm hurt/high, and nothing for another end'.",
    limits:
      'One candidate. The notes a person reads, and most of the words that name a harm, are in lesson-rules.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/lesson-rules.ts#lessonRecordsOf',
    'src/contexts/maintenance/domain/services/lesson-rules.ts#pullRequestRecords',
    'src/contexts/maintenance/domain/services/lesson-rules.ts#canaryRecords',
    'src/contexts/maintenance/domain/services/lesson-rules.ts#revertNamesEffect',
  ],
  histories: HISTORIES,
  label: ({ showsIt, stage, pullRequest, canary, known }) =>
    `its replays ${showsIt ? 'showed' : 'did not show'} the pattern; the candidate ${known ? 'was' : 'is gone, and was'} ${stage}; pull request: ${pullRequest.state}${pullRequest.state === 'merged' ? ` by ${pullRequest.route ?? 'nobody'}, and it ${pullRequest.afterwards}` : ''}; canary: ${canary}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('lessons', learned(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'lessons',
      'one lesson for each thing the search showed',
      seen(observations, 'lessons'),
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
      name: 'a search teaches nothing',
      law: 'one lesson for each thing the search showed',
      history: { enumerated: 0 },
      corrupt: saying('lessons', []),
    },
  ],
});
