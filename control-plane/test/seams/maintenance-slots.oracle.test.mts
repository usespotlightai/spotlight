// Which pattern a line files next by itself, and when it files none because its slots are taken.
//
//   one task slot, one fix open, a pattern of the code waits    // → none: the slot is taken
//   two patterns wait, the second ranks higher                  // → the second
//   both rank the same                                          // → the one that waits longest
//   one waits for a search a replay can prove, a higher one
//   only for a canary                                           // → the first
import type {
  Pattern,
  PatternEvidence,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { MaintenanceSlotsFullError } from '@maintenance/domain/exceptions/maintenance-slots-full.error';
import {
  type AutomaticFiling,
  ensureSlotFree,
  filedNext,
  slotsFull,
} from '@maintenance/domain/services/maintenance-slots';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- Three patterns of a line, and its slots ----

const STAGES = [
  'waits for a task',
  'waits for a task, but may not be filed now',
  'waits for a task, but could not be filed just before',
  'waits for a task, linked to the first',
  'waits for a task, linked to one no longer there',
  'has its own fix open',
  'shares an open fix',
  'waits for a search',
  'waits for a search only a canary can prove',
  'is searched',
  'is searched for a canary',
  'went to the search of the first',
  'is searched, but the search is over',
] as const;

type Stage = (typeof STAGES)[number];

interface Slots {
  readonly tasks: number;
  readonly searches: number;
  // What the line files by itself.
  readonly files: 'both' | 'tasks' | 'searches';
}

const SLOTS: readonly Slots[] = [
  { tasks: 1, searches: 1, files: 'both' },
  { tasks: 2, searches: 2, files: 'both' },
  { tasks: 2, searches: 1, files: 'tasks' },
  { tasks: 1, searches: 2, files: 'searches' },
];

interface History {
  // The last one waits longest.
  readonly stages: readonly Stage[];
  // The place of one that ranks above the others, if any.
  readonly highest: number | null;
  readonly slots: Slots;
}

// The first cannot be linked to itself.
const FIRST = STAGES.filter(
  (stage) =>
    stage !== 'waits for a task, linked to the first' &&
    stage !== 'went to the search of the first',
);

const HISTORIES: readonly History[] = FIRST.flatMap((first) =>
  STAGES.flatMap((second) =>
    STAGES.flatMap((third) =>
      SLOTS.flatMap((slots) =>
        [null, 0].map((highest) => ({
          stages: [first, second, third],
          highest,
          slots,
        })),
      ),
    ),
  ),
);

// ---- The model ----

const CANARY: ReadonlySet<Stage> = new Set([
  'waits for a search only a canary can prove',
  'is searched for a canary',
]);

const NEEDS: Readonly<Partial<Record<Stage, string>>> = {
  'waits for a task': 'a task',
  'waits for a task, linked to one no longer there': 'a task',
  'waits for a search': 'a search',
  'waits for a search only a canary can prove': 'a canary',
};

const expectedOf = ({
  stages,
  highest,
  slots,
}: History): { readonly next: number | null; readonly full: boolean } => {
  const fixes = new Set(
    stages.flatMap((stage, at) => {
      if (stage === 'shares an open fix') {
        return ['shared'];
      }

      return stage === 'has its own fix open' ? [`of ${at}`] : [];
    }),
  );
  // Those that went to the search of the first hold one slot with it, among those of its kind.
  const searches = new Map(
    stages.flatMap((stage, at): [number, boolean][] => {
      if (stage === 'went to the search of the first') {
        return [[0, CANARY.has(stages[0])]];
      }

      return stage === 'is searched' || stage === 'is searched for a canary'
        ? [[at, CANARY.has(stage)]]
        : [];
    }),
  );
  const open = (canary: boolean) =>
    [...searches.values()].filter((each) => each === canary).length;
  const full = fixes.size >= slots.tasks;
  const free: Readonly<Record<string, boolean>> = {
    'a task': slots.files !== 'searches' && !full,
    'a search': slots.files !== 'tasks' && open(false) < slots.searches,
    'a canary': slots.files !== 'tasks' && open(true) < 1,
  };
  const waiting = stages.flatMap((stage, at) => {
    const need = NEEDS[stage];

    return need !== undefined && free[need] ? [{ need, at }] : [];
  });
  const first = waiting.filter((each) => each.need !== 'a canary');
  const among = first.length > 0 ? first : waiting;

  return {
    // The last one waits longest.
    next:
      among.find((each) => each.at === highest)?.at ?? among.pop()?.at ?? null,
    full,
  };
};

// ---- The driver ----

const NOW = new Date('2026-12-24T10:00:00.000Z');

const idOf = (at: number): PatternId => PatternId.of(`pattern_${at}`);

const evidenceOf = (stage: Stage): PatternEvidence =>
  CANARY.has(stage)
    ? partial<Extract<PatternEvidence, { source: 'usage' }>>({
        source: 'usage',
        finding: partial<UsageFinding>({ detector: 'hand-off-bounce' }),
      })
    : partial<Extract<PatternEvidence, { source: 'corrections' }>>({
        source: 'corrections',
      });

const LINKED: Readonly<Partial<Record<Stage, PatternId>>> = {
  'waits for a task, linked to the first': idOf(0),
  'waits for a task, linked to one no longer there':
    PatternId.of('pattern_gone'),
};

const linkOf = (stage: Stage): Pattern['link'] => {
  const to = LINKED[stage];

  return to ? { to, reason: 'Seen in the same 2 runs', at: NOW } : null;
};

const patternOf = (stage: Stage, at: number, highest: number | null): Pattern =>
  partial<Pattern>({
    id: idOf(at),
    evidence: evidenceOf(stage),
    link: linkOf(stage),
    holdsSlot:
      stage === 'has its own fix open' || stage === 'shares an open fix',
    fixedIn: stage === 'shares an open fix' ? TaskId.of('task_shared') : null,
    filesTo: stage.startsWith('waits for a task') ? 'task' : 'search',
    filesAutomatically: stage.startsWith('waits for a task'),
    searchesAutomatically: (_now: Date, afterVerdict = false) =>
      !afterVerdict && stage.startsWith('waits for a search'),
    searchEnd: null,
    waitsForSearch: () =>
      stage.startsWith('is searched') ||
      stage === 'went to the search of the first',
    searchAsk: idOf(stage === 'went to the search of the first' ? 0 : at),
    filingBlock: () =>
      stage === 'waits for a task, but may not be filed now'
        ? 'search-asked'
        : null,
    rank: () => (at === highest ? 2 : 1),
    surfacedAt: new Date(NOW.getTime() - at * 60_000),
  });

const placesOf = (stages: readonly Stage[], stage: Stage) =>
  stages.flatMap((each, at) => (each === stage ? [idOf(at)] : []));

const refusedOf = (patterns: readonly Pattern[], most: number): boolean => {
  try {
    ensureSlotFree(patterns, most);
    return false;
  } catch (error) {
    if (error instanceof MaintenanceSlotsFullError) {
      return true;
    }
    throw error;
  }
};

oracleProperty({
  id: 'maintenance-slots',
  law: {
    statement:
      'A line that files patterns itself files one next only into a free slot. Each open maintenance fix takes one task slot, however many linked patterns it fixes. Each running station search takes one search slot, however many patterns went to it; a search only a canary can prove takes the single slot of its own kind instead, and one that is over takes none. Of the patterns that wait and may be filed, those that a canary would prove come last; then the highest ranked goes first, and among equals the one that has waited longest. A pattern linked to another on the line is never filed by itself, nor is one that could not be filed just before. What a line does not file by itself waits.',
    authority:
      "maintenance-slots.ts: 'Linked patterns filed to one task hold one slot between them', 'A pattern linked under another that is still on the line is filed with that one, never on its own' and 'the highest ranked of those waiting for a pool with a free slot, the longest waiting first among equals'. pattern-filing.service.spec.ts: 'files itself when the line files maintenance tasks, and only into a free slot', 'files the highest ranked waiting pattern once a slot frees', 'refuses a second task while the line’s maintenance slot is held', 'fills every free search slot, and stops at the line’s most open searches', 'asks a search a replay can prove before a higher ranked one that only proposes for a canary, and gives those their own slot (DOP-12)' and 'leaves the slot to the next pattern when one cannot be filed, and says so'.",
    limits:
      'Three patterns, one filing. Each pattern only says what it waits for or holds: when it does is in the unit tests of the pattern. One that a line searches again after a verdict is in search-again.spec.ts, and what happens as it is filed in pattern-filing.service.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/maintenance-slots.ts#filedNext',
    'src/contexts/maintenance/domain/services/maintenance-slots.ts#slotsFull',
    'src/contexts/maintenance/domain/services/maintenance-slots.ts#ensureSlotFree',
    'src/contexts/maintenance/domain/services/maintenance-slots.ts#followsAnother',
    'src/contexts/maintenance/domain/services/maintenance-slots.ts#searchSlotFree',
    'src/contexts/maintenance/domain/services/maintenance-slots.ts#holdsSearchSlot',
  ],
  histories: HISTORIES,
  label: ({ stages, highest, slots }) =>
    `${stages.map((stage, at) => `${stage}${at === highest ? ', ranked highest' : ''}`).join('; ')}; ${slots.tasks} task slots, ${slots.searches} search slots, files ${slots.files}`,
  model: expectedOf,
  driver: noting(({ stages, highest, slots }, observe) => {
    const patterns = stages.map((stage, at) => patternOf(stage, at, highest));
    const filing: AutomaticFiling = {
      maxOpen: slots.tasks,
      searchMaxOpen: slots.searches,
      searchesOver: placesOf(stages, 'is searched, but the search is over'),
      tasks: slots.files !== 'searches',
      searches: slots.files !== 'tasks',
    };
    const next = filedNext(
      patterns,
      filing,
      NOW,
      placesOf(stages, 'waits for a task, but could not be filed just before'),
    );

    observe('next', next && patterns.indexOf(next));
    observe('full', [
      slotsFull(patterns, slots.tasks),
      refusedOf(patterns, slots.tasks),
    ]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'next',
      'the pattern that is filed next',
      seen(observations, 'next'),
      expected.next,
    ) ??
    differs(
      'full',
      'whether every task slot is taken',
      seen(observations, 'full'),
      [expected.full, expected.full],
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
      name: 'it files none though a slot is free',
      law: 'the pattern that is filed next',
      history: { enumerated: 0 },
      corrupt: saying('next', null),
    },
    {
      name: 'a line without open fixes is full',
      law: 'whether every task slot is taken',
      history: { enumerated: 0 },
      corrupt: saying('full', [true, true]),
    },
  ],
});
