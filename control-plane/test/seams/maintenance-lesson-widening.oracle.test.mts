// When a lesson that was learned at one place starts to apply to a wider one.
//
//   another line of the team learned the same, with confidence       // → from the line to the team
//   only the same line, or only the same pattern, learned it again   // → it stays
//   the team already has the lesson                                  // → it stays
//   another team learned it on one of its lines                      // → it stays until that team has it
import { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import { wideningOf } from '@maintenance/domain/services/lesson-scope';
import type { LessonScope } from '@maintenance/domain/value-objects/lesson-evidence';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- The lessons ----

const SCOPES = ['station', 'line', 'team', 'workspace'] as const;

// Where a lesson was learned, next to the one in question.
const LEARNED = [
  'at its station',
  'at another station of its line',
  'on another line of its team',
  'in another team',
  'at a third station of its line',
  'on a third line of its team',
  'in a third team',
] as const;

// What may keep a lesson from confirming another.
const FLAWS = [
  'none',
  'not sure enough',
  'no longer seen',
  'replaced by another',
  'about a file of its station',
  'nothing decided',
  'only the gate says it',
] as const;

const SAYS = [
  'the same',
  'the same in other words',
  'another thing',
  'the opposite',
] as const;

interface Peer {
  readonly scope: LessonScope;
  readonly learned: (typeof LEARNED)[number];
  readonly flaw: (typeof FLAWS)[number];
  readonly says: (typeof SAYS)[number];
  readonly fromItsPattern: boolean;
}

interface History {
  readonly scope: LessonScope;
  readonly flaw: (typeof FLAWS)[number];
  readonly peers: readonly Peer[];
}

const GOOD = {
  flaw: 'none',
  says: 'the same',
  fromItsPattern: false,
} as const;

const PLACED: readonly Peer[] = SCOPES.flatMap((scope) =>
  LEARNED.slice(0, 4).map((learned) => ({ ...GOOD, scope, learned })),
);

// Learned at a third place, each of the width that place counts for.
const THIRD: readonly Peer[] = [
  { ...GOOD, scope: 'station', learned: 'at a third station of its line' },
  { ...GOOD, scope: 'line', learned: 'on a third line of its team' },
  { ...GOOD, scope: 'team', learned: 'in a third team' },
];

const PEERS: readonly Peer[] = PLACED.flatMap((peer) => [
  ...FLAWS.map((flaw) => ({ ...peer, flaw })),
  ...SAYS.slice(1).map((says) => ({ ...peer, says })),
  { ...peer, fromItsPattern: true },
]);

const HISTORIES: readonly History[] = SCOPES.flatMap((scope) => [
  ...FLAWS.flatMap((flaw) => [
    { scope, flaw, peers: [] },
    ...PLACED.map((peer) => ({ scope, flaw, peers: [peer] })),
  ]),
  ...PEERS.map((peer) => ({ scope, flaw: 'none' as const, peers: [peer] })),
  ...PEERS.flatMap((one) =>
    [...PLACED, ...THIRD].map((other) => ({
      scope,
      flaw: 'none' as const,
      peers: [one, other],
    })),
  ),
]);

// ---- The model ----

interface Widened {
  readonly to: LessonScope;
  // The places of the peers that confirm it.
  readonly confirmedBy: readonly number[];
  readonly places: number;
}

// The narrowest place that holds both the lesson and this one, as its position in SCOPES: 0 when both were learned at one station, 1 at two stations of one line, 2 on two lines of one team, 3 in two teams. So a lesson that holds for a place of this width or a wider one holds for both.
const FAR: Readonly<Record<Peer['learned'], number>> = {
  'at its station': 0,
  'at another station of its line': 1,
  'on another line of its team': 2,
  'in another team': 3,
  'at a third station of its line': 1,
  'on a third line of its team': 2,
  'in a third team': 3,
};

const farOf = ({ learned }: Peer): number => FAR[learned];

const expectedOf = ({ scope, flaw, peers }: History): Widened | null => {
  const width = SCOPES.indexOf(scope);
  const to = SCOPES[width + 1];

  if (scope === 'workspace' || flaw !== 'none') {
    return null;
  }

  const teaches = (peer: Peer): boolean =>
    peer.flaw === 'none' &&
    (peer.says === 'the same' || peer.says === 'the same in other words');
  const alreadyWider = peers.some(
    (peer) =>
      SCOPES.indexOf(peer.scope) > width &&
      teaches(peer) &&
      farOf(peer) <= SCOPES.indexOf(peer.scope),
  );
  // Of the same width, learned outside its place, but inside the next wider one.
  const confirming = peers.flatMap((peer, at) =>
    peer.scope === scope &&
    teaches(peer) &&
    !peer.fromItsPattern &&
    farOf(peer) === width + 1
      ? [at]
      : [],
  );

  return alreadyWider || confirming.length === 0
    ? null
    : {
        to,
        confirmedBy: confirming,
        // Its own place, and each other one once.
        places: 1 + new Set(confirming.map((at) => peers[at].learned)).size,
      };
};

// ---- The driver ----

const DAY_MS = 86_400_000;

const NOW = new Date('2026-12-24T10:00:00.000Z');

const PLACES = {
  itself: ['team_1', 'line_1', 'station_1'],
  'at its station': ['team_1', 'line_1', 'station_1'],
  'at another station of its line': ['team_1', 'line_1', 'station_2'],
  'on another line of its team': ['team_1', 'line_2', 'station_3'],
  'in another team': ['team_2', 'line_3', 'station_4'],
  'at a third station of its line': ['team_1', 'line_1', 'station_5'],
  'on a third line of its team': ['team_1', 'line_4', 'station_6'],
  'in a third team': ['team_3', 'line_5', 'station_7'],
} as const;

const CUES = {
  'the same': 'The agent hands off without rebasing on the latest main',
  'the same in other words':
    'Agent opens the hand-off before rebasing onto latest main',
  'another thing': 'Large screenshots fill the context window early',
  'the opposite': 'The agent hands off without rebasing on the latest main',
} as const;

const lessonOf = (
  id: string,
  scope: LessonScope,
  learned: keyof typeof PLACES,
  flaw: (typeof FLAWS)[number],
  says: (typeof SAYS)[number],
  pattern: string,
): Lesson => {
  const [team, line, station] = PLACES[learned];
  const at = new Date(
    NOW.getTime() - (flaw === 'no longer seen' ? 91 : 90) * DAY_MS,
  );
  const lesson = Lesson.learned({
    id: LessonId.of(id),
    place: {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of(team),
      lineId: LineId.of(line),
      stationId: StationId.of(station),
      scope,
      kind: 'domain',
      failureMode: 'correction',
      cue: `When runs show: ${CUES[says]}${flaw === 'about a file of its station' ? ' in scripts/release/run.sh' : ''}`,
      patternId: PatternId.of(pattern),
    },
    component: 'prompt',
    change: null,
    evidence: {
      source: 'canary',
      ref: 'canary_1',
      at,
      proposerVisible: flaw !== 'only the gate says it',
      finding:
        flaw === 'nothing decided'
          ? 'inconclusive'
          : says === 'the opposite'
            ? 'hurt'
            : 'helped',
      note: 'What its canary showed',
      confidence: flaw === 'not sure enough' ? 'low' : 'medium',
    },
    now: at,
  });

  return flaw === 'replaced by another'
    ? lesson.supersede(LessonId.of('lesson_newer'))
    : lesson;
};

const widened = ({ scope, flaw, peers }: History): unknown => {
  const itself = lessonOf(
    'lesson_itself',
    scope,
    'itself',
    flaw,
    'the same',
    'pattern_itself',
  );
  const others = peers.map((peer, at) =>
    lessonOf(
      `lesson_${at}`,
      peer.scope,
      peer.learned,
      peer.flaw,
      peer.says,
      peer.fromItsPattern ? 'pattern_itself' : `pattern_${at}`,
    ),
  );
  const widening = wideningOf(itself, [itself, ...others], NOW);

  return (
    widening && {
      to: widening.to,
      confirmedBy: widening.confirmedBy.map((each) =>
        Number(each.value.split('_')[1]),
      ),
      places: Number(/: (\d+) /.exec(widening.note)?.[1]),
    }
  );
};

oracleProperty({
  id: 'maintenance-lesson-widening',
  law: {
    statement:
      'A lesson widens by one step, from its station to its line, to its team, to its workspace, when a lesson of the same width says the same, was learned at another place within that wider one, and comes from another pattern. Both must be sure enough, seen within 90 days, not replaced, decided on what proposers may see, and free of a file of their station. It says at how many places that was learned, its own among them and each once. It stays when a wider lesson that holds there already teaches the same.',
    authority:
      "lesson-scope.spec.ts: 'widens a line’s lesson to its team when another line of the team learned the same with medium confidence, and records why', 'widens one step only, a team’s lesson to the workspace only when another team learned the same', 'keeps a lesson where it is without independent, confident, alike evidence, or when a wider one already covers it', 'counts only peers of other patterns that hold elsewhere and stand, and is not held back by a weak wider lesson' and 'takes no confirmation from a lesson too stale to show in a brief'.",
    limits:
      'At most two other lessons, one of them without a flaw. Which words say the same is tried with two sentences only, and which words name a file with one.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/lesson-scope.ts#wideningOf',
    'src/contexts/maintenance/domain/services/lesson-scope.ts#confirms',
    'src/contexts/maintenance/domain/services/lesson-scope.ts#echoes',
    'src/contexts/maintenance/domain/services/lesson-scope.ts#placeAt',
    'src/contexts/maintenance/domain/services/lesson-scope.ts#widerScopeOf',
    'src/contexts/maintenance/domain/services/lesson-scope.ts#rankOf',
  ],
  histories: HISTORIES,
  label: ({ scope, flaw, peers }) =>
    `a lesson of its ${scope}, flaw: ${flaw}; ${peers.map((peer) => `one of the ${peer.scope} learned ${peer.learned} says ${peer.says}, flaw: ${peer.flaw}${peer.fromItsPattern ? ', from the same pattern' : ''}`).join('; ') || 'no other'}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('widened', widened(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'widened',
      'one step wider when another place learned the same by itself',
      seen(observations, 'widened'),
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
      name: 'a lesson widens by itself',
      law: 'one step wider when another place learned the same by itself',
      history: { enumerated: 0 },
      corrupt: saying('widened', { to: 'line', confirmedBy: [], places: 1 }),
    },
  ],
});
