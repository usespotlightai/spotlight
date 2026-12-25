// Which patterns of a line go together, and under which of them.
//
//   two waiting patterns show the same cause                // → the second goes with the first
//   A and B overlap, B and C overlap, A and C do not        // → B goes with A, C on its own
//   one of them is filed to a task already                  // → a waiting one of the code goes into it
//   a person unlinked A from B, and both overlap C          // → never together, not through C either
import type {
  Pattern,
  PatternEvidence,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { patternLinksOf } from '@maintenance/domain/services/pattern-links';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type {
  UsageExample,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- Three patterns of a line ----

const STAGES = [
  'code, watched',
  'code, waits for the team',
  'config, watched',
  'config, waits for the team',
  'filed to a task',
  'filed to a task with another',
  'leads a search',
  'went to the search of another',
  'for the team to change',
] as const;

type Stage = (typeof STAGES)[number];

// Which of them show the same cause, by their places.
const OVERLAPS = [
  [],
  [[0, 1]],
  [
    [0, 1],
    [1, 2],
  ],
  [
    [0, 2],
    [1, 2],
  ],
  [
    [0, 1],
    [0, 2],
    [1, 2],
  ],
] as const;

const TWISTS = [
  'nothing else',
  'a person unlinked the first two',
  'the last is of another station',
  'the last ranks above the others',
  'the last waits for the team the longest',
] as const;

interface History {
  readonly stages: readonly Stage[];
  readonly overlaps: readonly (readonly [number, number])[];
  readonly twist: (typeof TWISTS)[number];
}

const showSame = ({ overlaps }: History, a: number, b: number): boolean =>
  overlaps.some((pair) => pair.includes(a) && pair.includes(b));

const stationOf = ({ twist }: History, at: number): number =>
  at === 2 && twist === 'the last is of another station' ? 1 : 0;

const unlinkedIn = ({ twist }: History, a: number, b: number): boolean =>
  twist === 'a person unlinked the first two' && a + b === 1;

const PLACES = [0, 1, 2] as const;

// A waiting pattern of the code that could go into an open task and as well to a running search of its station. Which of the two it goes to is not decided yet, so it is not judged.
const couldGoToTaskOrSearch = (history: History): boolean =>
  PLACES.some((at) => {
    const couldGoTo = (stage: Stage) =>
      PLACES.some(
        (lead) =>
          history.stages[lead] === stage &&
          showSame(history, lead, at) &&
          !unlinkedIn(history, lead, at) &&
          (stage !== 'leads a search' ||
            stationOf(history, lead) === stationOf(history, at)),
      );

    return (
      history.stages[at].startsWith('code') &&
      couldGoTo('filed to a task') &&
      couldGoTo('leads a search')
    );
  });

const ALL: readonly History[] = STAGES.flatMap((first) =>
  STAGES.flatMap((second) =>
    STAGES.flatMap((third) =>
      OVERLAPS.flatMap((overlaps) =>
        TWISTS.map((twist) => ({
          stages: [first, second, third],
          overlaps,
          twist,
        })),
      ),
    ),
  ),
);

const HISTORIES = ALL.filter((history) => !couldGoToTaskOrSearch(history));

// ---- The model ----

const WAITING = [
  'config, waits for the team',
  'code, waits for the team',
  'config, watched',
  'code, watched',
] as const satisfies readonly Stage[];

// The place each waiting pattern goes under, null for one on its own, by its place.
const expectedOf = (
  history: History,
): readonly (readonly [number, number | null])[] => {
  const { stages, twist } = history;
  const isConfig = (at: number): boolean => stages[at].startsWith('config');
  const lastFirst =
    twist === 'the last ranks above the others' ||
    twist === 'the last waits for the team the longest';

  // Those a waiting one can go under: the filed ones first.
  const groups: { lead: number; members: number[] }[] = PLACES.filter(
    (at) => stages[at] === 'filed to a task' || stages[at] === 'leads a search',
  ).map((lead) => ({ lead, members: [lead] }));
  // The time one waits counts only for those that wait for the team.
  const orderOf = (stage: Stage) =>
    lastFirst &&
    (twist === 'the last ranks above the others' ||
      stage.endsWith('waits for the team'))
      ? [2, 0, 1]
      : [0, 1, 2];
  const goes = new Map<number, number | null>();

  // Of two filed to a task, or of two that lead a search, the higher rank comes first.
  if (twist === 'the last ranks above the others') {
    groups.sort((a, b) => Number(b.lead === 2) - Number(a.lead === 2));
  }

  for (const stage of WAITING) {
    for (const at of orderOf(stage).filter((each) => stages[each] === stage)) {
      const into = groups.find(({ lead, members }) => {
        if (
          !showSame(history, lead, at) ||
          members.some((member) => unlinkedIn(history, member, at))
        ) {
          return false;
        }

        if (stages[lead] === 'filed to a task') {
          return !isConfig(at);
        }

        if (stages[lead] === 'leads a search' || isConfig(lead)) {
          return stationOf(history, lead) === stationOf(history, at);
        }

        return !isConfig(at);
      });

      if (into) {
        into.members.push(at);
      } else {
        groups.push({ lead: at, members: [at] });
      }

      goes.set(at, into?.lead ?? null);
    }
  }

  return PLACES.flatMap((at) => {
    const to = goes.get(at);

    return to === undefined ? [] : [[at, to] as const];
  });
};

// ---- The driver ----

const NOW = new Date('2026-12-16T10:00:00.000Z');

const NAMES = ['first', 'second', 'third'] as const;

const FIELDS: Readonly<Record<Stage, Partial<Pattern>>> = {
  'code, watched': { state: 'watching', filesTo: 'task' },
  'code, waits for the team': { state: 'surfaced', filesTo: 'task' },
  'config, watched': { state: 'watching', filesTo: 'search' },
  'config, waits for the team': { state: 'surfaced', filesTo: 'search' },
  'filed to a task': {
    state: 'filed',
    filesTo: 'task',
    fixedIn: TaskId.of('task_fix'),
  },
  'filed to a task with another': {
    state: 'filed',
    filesTo: 'task',
    fixedIn: TaskId.of('task_fix'),
    link: {
      to: PatternId.of('elsewhere'),
      reason: 'Seen together',
      at: new Date('2026-12-15T10:00:00.000Z'),
    },
  },
  'leads a search': { state: 'fixing', filesTo: 'search', leadsSearch: true },
  'went to the search of another': { state: 'fixing', filesTo: 'search' },
  'for the team to change': { state: 'surfaced', filesTo: 'team' },
};

const patternsOf = ({ stages, overlaps, twist }: History): Pattern[] => {
  const patterns = stages.map((stage, at): Pattern => {
    const moved = at === 2 && twist === 'the last is of another station';
    const station = StationId.of(moved ? 'station_other' : 'station_build');
    const longest =
      at === 2 && twist === 'the last waits for the team the longest';
    const highest = at === 2 && twist === 'the last ranks above the others';
    // Two runs of their own for each pair that shows the same cause.
    const runs = overlaps.flatMap((pair) =>
      pair.some((each) => each === at)
        ? [`run_${pair.join('_')}_a`, `run_${pair.join('_')}_b`]
        : [],
    );

    return partial<Pattern>({
      fixedIn: null,
      link: null,
      leadsSearch: false,
      ...FIELDS[stage],
      id: PatternId.of(NAMES[at]),
      source: 'usage',
      stations: [station],
      mainStation: station,
      stationToSearch: station,
      rank: () => (highest ? 2 : 1),
      surfacedAt: stage.endsWith('waits for the team')
        ? new Date(NOW.getTime() - (longest ? 2 : 1) * 60_000)
        : null,
      separatedBy: (other) =>
        twist === 'a person unlinked the first two' &&
        at < 2 &&
        !other.id.equals(PatternId.of('third')),
      evidence: partial<PatternEvidence & { readonly source: 'usage' }>({
        source: 'usage',
        detector: 'cost-outlier',
        stationId: station,
        finding: partial<UsageFinding>({
          subject: null,
          namedTasks: [],
          examples: runs.map((run) =>
            partial<UsageExample>({
              runId: RunId.of(run),
              taskId: TaskId.of(`task of ${NAMES[at]}`),
            }),
          ),
        }),
      }),
    });
  });

  // The last first, so that no order is a promise.
  return patterns.reverse();
};

oracleProperty({
  id: 'maintenance-links-of-a-line',
  law: {
    statement:
      'Each waiting pattern of a line goes under the first one that shows the same cause and can take it, else it is on its own. Those already filed come first, then those that wait for the team, then those watched; among the last two the ones about the station config first; then the higher rank, then the one that waits longest. A task already filed takes only patterns of the code. A running search, and a waiting pattern of the config, take any pattern of their station and none of another; a waiting pattern of the code takes only others of the code. A pattern never goes with one that a person unlinked it from, not through a third one either. What is filed keeps its link, and what is for the team to change is never linked.',
    authority:
      "pattern-links.spec.ts: 'links each pattern only to a lead whose own evidence it overlaps, with why', 'never links a pattern a person unlinked, nor through a third one', 'puts a waiting pattern into the task of a filed one, and never merges two filed tasks', 'never puts a station pattern into a task already filed: it leads its own search' and 'links two station patterns of one station into one search, and not those of two stations'.",
    limits:
      'Three patterns, which show the same cause by the runs they share. A waiting pattern of the code that shows the same cause as an open task and as a running search of its station is not judged: whether it goes to the task or to the search is not decided yet. What else shows it is in the oracle maintenance-same-cause. Of two that are equal in all of this, the order of their ids decides; that is only so that the answer stays the same.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/pattern-links.ts#patternLinksOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#linkable',
    'src/contexts/maintenance/domain/services/pattern-links.ts#joinable',
    'src/contexts/maintenance/domain/services/pattern-links.ts#open',
    'src/contexts/maintenance/domain/services/pattern-links.ts#takes',
    'src/contexts/maintenance/domain/services/pattern-links.ts#leadRankOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#leadOrder',
  ],
  histories: HISTORIES,
  label: ({ stages, overlaps, twist }) =>
    `${stages.map((stage, at) => `${NAMES[at]}: ${stage}`).join('; ')}; the same cause: ${overlaps.map((pair) => pair.map((at) => NAMES[at]).join(' and ')).join(', ') || 'none'}; ${twist}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    const placeOf = (pattern: Pattern): number =>
      NAMES.findIndex((name) => name === pattern.id.value);

    observe(
      'links',
      patternLinksOf(patternsOf(history), NOW)
        .map(({ pattern, link }) => [
          placeOf(pattern),
          link && placeOf(link.to),
        ])
        .sort(([a], [b]) => Number(a) - Number(b)),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'links',
      'each under the first of its cause that can take it',
      seen(observations, 'links'),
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
      name: 'two that show no common cause go together',
      law: 'each under the first of its cause that can take it',
      history: { enumerated: 0 },
      corrupt: saying('links', [
        [0, null],
        [1, 0],
        [2, null],
      ]),
    },
  ],
});
