// Which lessons a brief about a station holds: those that apply there, the ones about its own failure first.
//
//   a lesson of another line, or of another station        // → not
//   the same lesson twice                                  // → the surer one, then the newer one
//   the team learned the same as the station, as surely    // → only that of the team
//   nothing new was seen of it for more than 90 days       // → not
//   seven lessons                                          // → the first five
import { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import { lessonsForBrief } from '@maintenance/domain/services/lesson-selection';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- The lessons ----

interface Kept {
  readonly scope: 'workspace' | 'team' | 'line' | 'station';
  // Where it was learned: at the station of the brief, at the next one of its line, or in another team.
  readonly learned: 'here' | 'next door' | 'elsewhere';
  // The second is the first in other words.
  readonly says: 'one thing' | 'one thing otherwise' | 'another thing';
  readonly surely: boolean;
  // What sets it apart from the failure and the part of the config that the brief is about, if anything does.
  readonly on?: 'another failure' | 'another part of the config';
  // Days since something was seen of it.
  readonly age: number;
}

const KEPT: readonly Kept[] = [
  {
    scope: 'station',
    learned: 'here',
    says: 'one thing',
    surely: true,
    age: 1,
  },
  {
    scope: 'station',
    learned: 'here',
    says: 'one thing',
    surely: false,
    age: 2,
  },
  {
    scope: 'station',
    learned: 'here',
    says: 'one thing',
    surely: false,
    age: 90,
  },
  {
    scope: 'station',
    learned: 'here',
    says: 'one thing',
    surely: true,
    age: 91,
  },
  {
    scope: 'station',
    learned: 'here',
    says: 'one thing otherwise',
    surely: false,
    age: 2,
  },
  {
    scope: 'station',
    learned: 'next door',
    says: 'another thing',
    surely: true,
    age: 3,
  },
  {
    scope: 'line',
    learned: 'next door',
    says: 'one thing',
    surely: true,
    age: 1,
  },
  {
    scope: 'line',
    learned: 'elsewhere',
    says: 'another thing',
    surely: true,
    age: 1,
  },
  {
    scope: 'line',
    learned: 'here',
    says: 'another thing',
    surely: false,
    age: 4,
  },
  {
    scope: 'team',
    learned: 'next door',
    says: 'one thing',
    surely: true,
    age: 5,
  },
  {
    scope: 'team',
    learned: 'elsewhere',
    says: 'one thing',
    surely: true,
    age: 1,
  },
  {
    scope: 'workspace',
    learned: 'elsewhere',
    says: 'one thing otherwise',
    surely: false,
    age: 2,
  },
  {
    scope: 'workspace',
    learned: 'elsewhere',
    says: 'another thing',
    surely: true,
    age: 6,
  },
  {
    scope: 'station',
    learned: 'here',
    says: 'one thing',
    surely: true,
    age: 0,
    on: 'another failure',
  },
  {
    scope: 'station',
    learned: 'here',
    says: 'one thing',
    surely: true,
    age: 0,
    on: 'another part of the config',
  },
];

interface History {
  // In the order they were learned.
  readonly lessons: readonly Kept[];
  readonly about: 'the station' | 'the whole line';
}

const TRIPLES = KEPT.flatMap((first) =>
  KEPT.flatMap((second) => KEPT.map((third) => [first, second, third])),
);

const HISTORIES: readonly History[] = [...TRIPLES, KEPT].flatMap((lessons) => [
  { lessons, about: 'the station' as const },
  { lessons, about: 'the whole line' as const },
]);

// ---- The model ----

const WIDTH = { station: 0, line: 1, team: 2, workspace: 3 } as const;

// The places of the lessons in the brief, in its order.
const expectedOf = ({ lessons, about }: History): readonly number[] => {
  const applies = ({ scope, learned }: Kept): boolean => {
    if (scope === 'workspace') {
      return true;
    }

    if (learned === 'elsewhere') {
      return false;
    }

    return scope !== 'station' || learned === 'here' || about !== 'the station';
  };
  // Positive when the first is the stronger.
  const over = (one: Kept, other: Kept): number =>
    Number(one.surely) - Number(other.surely) || other.age - one.age;
  const topic = ({ says, on }: Kept) =>
    `${says === 'another thing'} ${on ?? ''}`;
  const read: { readonly at: number; readonly is: Kept }[] = [];

  for (const [at, is] of lessons.entries()) {
    if (!applies(is) || is.age > 90) {
      continue;
    }

    const twin = read.findIndex(
      (each) =>
        each.is.scope === is.scope &&
        each.is.says === is.says &&
        each.is.on === is.on &&
        // The lessons of a station are its own; a wider place is one place for all in it.
        (is.scope !== 'station' || each.is.learned === is.learned),
    );

    if (twin === -1) {
      read.push({ at, is });
    } else if (over(is, read[twin].is) > 0) {
      read[twin] = { at, is };
    }
  }

  // The failure says more than the station and the part of the config together, the station more than the part.
  const relevance = ({ learned, on }: Kept): number =>
    (on === 'another failure' ? 0 : 4) +
    (about === 'the station' && learned === 'here' ? 2 : 0) +
    (on === 'another part of the config' ? 0 : 1);

  return read
    .filter(
      (mine) =>
        !read.some((other) => {
          if (other === mine || topic(other.is) !== topic(mine.is)) {
            return false;
          }

          const wider = WIDTH[other.is.scope] - WIDTH[mine.is.scope];
          const stronger = over(other.is, mine.is);

          if (wider !== 0) {
            return wider > 0 && stronger >= 0;
          }

          return stronger > 0 || (stronger === 0 && other.at < mine.at);
        }),
    )
    .sort(
      (a, b) =>
        relevance(b.is) - relevance(a.is) || over(b.is, a.is) || a.at - b.at,
    )
    .slice(0, 5)
    .map(({ at }) => at);
};

// ---- The driver ----

const NOW = new Date('2026-12-24T10:00:00.000Z');

const DAY_MS = 86_400_000;

const CUES = {
  'one thing':
    'Runs repeat the integration test command without reading output',
  'one thing otherwise':
    'Repeats integration test commands and never reads the output',
  'another thing': 'Large screenshots fill the context window early',
} as const;

const PLACES = {
  here: { team: 'team_1', line: 'line_1', station: 'station_build' },
  'next door': { team: 'team_1', line: 'line_1', station: 'station_review' },
  elsewhere: { team: 'team_2', line: 'line_2', station: 'station_other' },
} as const;

const lessonOf = (kept: Kept, at: number): Lesson => {
  const place = PLACES[kept.learned];

  return Lesson.learned({
    id: LessonId.of(`lesson_${at}`),
    place: {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of(place.team),
      lineId: LineId.of(place.line),
      stationId: StationId.of(place.station),
      scope: kept.scope,
      kind: 'procedure',
      failureMode:
        kept.on === 'another failure' ? 'failing-tool-call' : 'retry-loop',
      cue: CUES[kept.says],
      patternId: null,
    },
    component: kept.on === 'another part of the config' ? 'skill' : 'prompt',
    change: null,
    evidence: {
      source: 'canary',
      ref: 'canary_1',
      at: new Date(NOW.getTime() - kept.age * DAY_MS),
      proposerVisible: true,
      finding: 'helped',
      note: 'Its canary did well',
      confidence: kept.surely ? 'high' : 'medium',
    },
    now: new Date(NOW.getTime() - 100 * DAY_MS + at),
  });
};

oracleProperty({
  id: 'maintenance-lessons-in-a-brief',
  law: {
    statement:
      'A brief about a station holds the lessons of the workspace, of its team, of its line and of the station itself, and one about a whole line those of all its stations; nothing learned for another place. A lesson with nothing new seen of it for more than 90 days is left out. Of lessons that say the same for the same place it holds the surer one, then the newer one, then the one learned first. When a wider lesson teaches the same at least as surely and as lately, it holds only the wider one. Lessons about another failure or another part of the config never say the same. Those about the failure of the brief come first, then those learned at the station, then those about its part of the config, then the surer, then the newer, and at most five.',
    authority:
      "lesson-selection.spec.ts: 'reads up to five of the station’s lessons, its failure mode first, then the most confident', 'leaves out lessons of other stations, ones only the gate speaks for, and ones with no new evidence for 90 days', 'reads lessons with the same key as one, the strongest on what proposers may see, so a gate result never chooses' and 'reads a team lesson learned on another line, and a narrower one it echoes through it'.",
    limits:
      'All lessons helped. No two different ones are equal in all that orders them. How words that differ are found to say the same is in lesson-scope.spec.ts, and what is hidden from proposers in the oracle maintenance-lesson-verdicts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/lesson-selection.ts#lessonsForBrief',
    'src/contexts/maintenance/domain/services/lesson-selection.ts#appliesTo',
    'src/contexts/maintenance/domain/services/lesson-selection.ts#relevanceOf',
    'src/contexts/maintenance/domain/services/lesson-selection.ts#stronger',
    'src/contexts/maintenance/domain/services/lesson-selection.ts#strengthOf',
    'src/contexts/maintenance/domain/services/lesson-selection.ts#readsThrough',
    'src/contexts/maintenance/domain/services/lesson-scope.ts#isWider',
    'src/contexts/maintenance/domain/services/lesson-scope.ts#isStale',
  ],
  histories: HISTORIES,
  label: ({ lessons, about }) =>
    `about ${about}: ${lessons.map(({ scope, learned, says, surely, age, on }) => `one of the ${scope} learned ${learned} says ${says} ${surely ? 'surely' : 'less surely'}, ${age} days ago${on ? `, about ${on}` : ''}`).join('; ')}`,
  model: expectedOf,
  driver: noting(({ lessons, about }, observe) => {
    observe(
      'brief',
      lessonsForBrief(
        lessons.map(lessonOf),
        {
          teamId: TeamId.of('team_1'),
          lineId: LineId.of('line_1'),
          stationId:
            about === 'the station' ? StationId.of('station_build') : null,
          failureModes: ['retry-loop'],
          components: ['prompt'],
        },
        NOW,
      ).map((each) => Number(each.id.value.split('_')[1])),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'brief',
      'each lesson that applies there, once, the strongest first',
      seen(observations, 'brief'),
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
      name: 'a brief without the lesson of its station',
      law: 'each lesson that applies there, once, the strongest first',
      history: { enumerated: 0 },
      corrupt: saying('brief', []),
    },
  ],
});
