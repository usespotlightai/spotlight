// What a lesson says of a change to a station’s config, and how surely, from all that was seen of it.
//
//   it merged, and the pattern went down                   // → helped, medium
//   then its canary did worse                              // → hurt, high
//   it was picked, then the search takes that back         // → only the last word counts
//   its canary did well, then is said to have ended unclear   // → the first word counts
//   the held-out tasks broke                               // → hurt, but no proposer sees that
import { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import type {
  LessonConfidence,
  LessonEvidence,
  LessonVerdict,
} from '@maintenance/domain/value-objects/lesson-evidence';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What is seen of one change, in order ----

interface Seen {
  readonly source: LessonEvidence['source'];
  readonly finding: LessonVerdict | null;
  readonly sure?: LessonConfidence;
}

const EVENTS = {
  'the search cannot prove it': { source: 'seed', finding: 'inconclusive' },
  'the quick screen drops it': { source: 'screen', finding: 'inconclusive' },
  'the gate finds it no better': { source: 'gate', finding: 'inconclusive' },
  'the gate finds that it breaks the station': {
    source: 'gate',
    finding: 'hurt',
  },
  'the search picks it': { source: 'pick', finding: 'helped' },
  'it merges': { source: 'merge', finding: null },
  'the pattern goes down after it': {
    source: 'before-after',
    finding: 'helped',
  },
  'its canary does well': { source: 'canary', finding: 'helped' },
  'its canary likely does well': {
    source: 'canary',
    finding: 'helped',
    sure: 'medium',
  },
  'its canary ends unclear': { source: 'canary', finding: 'inconclusive' },
  'it is reverted for the harm it did': { source: 'revert', finding: 'hurt' },
  'it is reverted for something else': {
    source: 'revert',
    finding: 'confounded',
  },
  'the pattern comes back': { source: 'recurrence', finding: 'no-effect' },
} as const satisfies Readonly<Record<string, Seen>>;

type Event = keyof typeof EVENTS;

const ALL = [
  'the search cannot prove it',
  'the quick screen drops it',
  'the gate finds it no better',
  'the gate finds that it breaks the station',
  'the search picks it',
  'it merges',
  'the pattern goes down after it',
  'its canary does well',
  'its canary likely does well',
  'its canary ends unclear',
  'it is reverted for the harm it did',
  'it is reverted for something else',
  'the pattern comes back',
] as const satisfies readonly Event[];

interface History {
  readonly events: readonly Event[];
  // Whether all of it has the same time, else each comes after the one before.
  readonly atOnce: boolean;
}

const HISTORIES: readonly History[] = sequences(ALL, 3)
  .filter((events) => events.length > 0)
  .flatMap((events) => [false, true].map((atOnce) => ({ events, atOnce })));

// ---- The model ----

interface Says {
  readonly verdict: LessonVerdict;
  readonly confidence: LessonConfidence;
  readonly newest: number;
  readonly pieces: number;
}

interface Expected {
  readonly says: Says;
  // What a proposer may read of it.
  readonly toProposers: Says | null;
}

const STAGES: ReadonlySet<string> = new Set(['screen', 'gate', 'pick']);

const saysOf = (
  events: readonly { readonly at: number; readonly is: Seen }[],
  atOnce: boolean,
): Says => {
  const strengthOf = ({ source, finding, sure }: Seen): number => {
    if (finding === null) {
      return 0;
    }

    if (source === 'canary') {
      return sure === 'medium' || finding === 'inconclusive' ? 2 : 3;
    }

    return finding === 'inconclusive' ? 1 : 2;
  };
  const most = Math.max(...events.map((each) => strengthOf(each.is)));
  const deciding = events.filter((each) => strengthOf(each.is) === most);
  const last = deciding[deciding.length - 1];
  const verdict = (most > 0 ? last.is.finding : null) ?? 'confounded';
  const confidence = (['low', 'low', 'medium', 'high'] as const)[most];

  return {
    verdict,
    confidence: verdict === 'confounded' ? 'low' : confidence,
    newest: atOnce ? 0 : Math.max(...events.map((each) => each.at)),
    pieces: events.length,
  };
};

const expectedOf = ({ events, atOnce }: History): Expected => {
  let kept: { readonly at: number; readonly is: Seen }[] = [];

  for (const [at, event] of events.entries()) {
    const is: Seen = EVENTS[event];

    if (STAGES.has(is.source)) {
      // The same word again is no news; another word of the search replaces the one before.
      if (!kept.some((each) => each.is === is)) {
        kept = [
          ...kept.filter((each) => !STAGES.has(each.is.source)),
          { at, is },
        ];
      }
    } else if (!kept.some((each) => each.is.source === is.source)) {
      kept = [...kept, { at, is }];
    }
  }

  const shown = kept.filter(
    ({ is }) => is.source !== 'gate' && is.source !== 'pick',
  );

  return {
    says: saysOf(kept, atOnce),
    toProposers: shown.length > 0 ? saysOf(shown, atOnce) : null,
  };
};

// ---- The driver ----

const START = Date.parse('2026-12-01T10:00:00.000Z');

const HOUR_MS = 3_600_000;

const learned = ({ events, atOnce }: History): Expected => {
  const evidenceAt = (event: Event, at: number): LessonEvidence => {
    const is: Seen = EVENTS[event];

    return {
      source: is.source,
      // One search, one pull request and one canary, so the same source speaks of the same thing.
      ref: STAGES.has(is.source) ? 'search_1' : is.source,
      at: new Date(START + (atOnce ? 0 : at) * HOUR_MS),
      proposerVisible: is.source !== 'gate' && is.source !== 'pick',
      finding: is.finding,
      note: event,
      ...(is.sure === undefined ? {} : { confidence: is.sure }),
    };
  };
  const [first, ...rest] = events.map(evidenceAt);
  const lesson = rest.reduce(
    (each, evidence) => each.withEvidence(evidence),
    Lesson.learned({
      id: LessonId.of('lesson_1'),
      place: {
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_build'),
        scope: 'team',
        kind: 'procedure',
        failureMode: 'retry-loop',
        cue: 'Runs repeat the same test command',
        patternId: null,
      },
      component: 'prompt',
      change: null,
      evidence: first,
      now: new Date(START),
    }),
  );
  const { visible } = lesson;
  const hoursOf = (at: Date): number => (at.getTime() - START) / HOUR_MS;

  return {
    says: {
      verdict: lesson.verdict,
      confidence: lesson.confidence,
      newest: hoursOf(lesson.lastEvidenceAt),
      pieces: lesson.evidence.length,
    },
    toProposers: visible && {
      verdict: visible.verdict,
      confidence: visible.confidence,
      newest: hoursOf(visible.lastEvidenceAt),
      pieces: visible.notes.length,
    },
  };
};

oracleProperty({
  id: 'maintenance-lesson-verdicts',
  law: {
    statement:
      'A lesson says what the strongest evidence says, and the last of those that are equally strong. A canary gives high confidence unless it says medium itself or ends unclear; what leaves the question open gives low, and everything else medium. A revert for something else, and evidence that decides nothing, leave it confounded and low. Of what one canary, one merge, one revert or one return of the pattern says, only the first word counts; of what the screen, the gate and the pick of one search say, only the last. A proposer reads the lesson without what the gate and the pick say of it, as if that did not exist, and does not read it at all when nothing else is known.',
    authority:
      "lesson.aggregate.spec.ts: 'derives its verdict and confidence from the strongest evidence, the newest among equals, and only a canary gives high', 'is confounded and low with nothing that decides, and after a revert for another cause', 'counts the same evidence once, and takes a search’s latest word on the candidate, as when it withdraws a pick' and 'shows a proposer only what it may see, with the verdict that evidence gives'.",
    limits:
      'One change with at most three things seen of it, from one search, one pull request and one canary, each heard in the order it happened. The evidence of a pull request on its own is not tried.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/lesson.aggregate.ts#Lesson.withEvidence',
    'src/contexts/maintenance/domain/aggregates/lesson.aggregate.ts#Lesson.visible',
    'src/contexts/maintenance/domain/aggregates/lesson.aggregate.ts#Lesson.lastEvidenceAt',
    'src/contexts/maintenance/domain/aggregates/lesson.aggregate.ts#latestOf',
    'src/contexts/maintenance/domain/value-objects/lesson-evidence.ts#readingOf',
    'src/contexts/maintenance/domain/value-objects/lesson-evidence.ts#weightOf',
  ],
  histories: HISTORIES,
  label: ({ events, atOnce }) =>
    `${events.join('; ')}${atOnce ? ' (all at once)' : ''}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('lesson', learned(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'lesson',
      'what the strongest evidence says, and nothing of the gate to proposers',
      seen(observations, 'lesson'),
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
      name: 'a lesson says nothing',
      law: 'what the strongest evidence says, and nothing of the gate to proposers',
      history: { enumerated: 0 },
      corrupt: saying('lesson', null),
    },
  ],
});
