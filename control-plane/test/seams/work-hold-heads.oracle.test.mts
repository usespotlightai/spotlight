// Which commits a hold names once it ends: what the people’s turns changed in each checkout.
//
//   turn 1 api a → b, turn 2 api b → c             // → api a → c
//   turn 1 api a → ?, turn 2 docs d → e            // → api from a, docs d → e
//   turn 1 api a → b, the line’s own run api x → y // → api a → b
import { itemAt } from '@shared-kernel/domain/item-at';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { Hold } from '@work/domain/entities/hold.entity';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { TurnHeads } from '@work/domain/value-objects/turn-heads.vo';

import { noting, saying, seen } from './histories';

const NOW = new Date(Date.UTC(2026, 8, 29, 12));
const FROM = 'run_line';
const TURNS = ['run_1', 'run_2', 'run_3'] as const;
const PATHS = ['api', 'docs'] as const;

type Path = (typeof PATHS)[number];

// What a run said of one checkout.
const SAID = ['nothing', 'its start', 'its end', 'both'] as const;

type Said = (typeof SAID)[number];
type Report = Readonly<Record<Path, Said>>;

const REPORTS: readonly Report[] = SAID.flatMap((api) =>
  SAID.map((docs) => ({ api, docs })),
);
const COME = ['in order', 'newest first'] as const;

interface History {
  readonly reports: readonly Report[];
  readonly come: (typeof COME)[number];
}

const HISTORIES: readonly History[] = COME.flatMap((come) =>
  REPORTS.flatMap((first) =>
    REPORTS.flatMap((second) =>
      REPORTS.map((third) => ({ come, reports: [first, second, third] })),
    ),
  ),
);

const START = { run_line: '0', run_1: '1', run_2: '2', run_3: '3' } as const;
const END = { run_line: 'a', run_1: 'b', run_2: 'c', run_3: 'd' } as const;

type Run = keyof typeof START;

const headsOf = (
  run: Run,
  report: Report,
  said: 'its start' | 'its end',
): readonly CheckoutHead[] =>
  PATHS.filter((path) => report[path] === said || report[path] === 'both').map(
    (path) =>
      CheckoutHead.of({
        path,
        commit: (said === 'its start' ? START : END)[run].repeat(40),
      }),
  );

const turnHeadsOf = (run: Run, report: Report): TurnHeads =>
  TurnHeads.of({
    runId: RunId.of(run),
    started: headsOf(run, report, 'its start'),
    ended: headsOf(run, report, 'its end'),
  });

type Commits = Readonly<Record<Path, string | null>>;

const commitsOf = (heads: readonly CheckoutHead[]): readonly string[] =>
  heads
    .map((each) => `${each.path} ${each.commit.slice(0, 1)}`)
    .sort((one, other) => one.localeCompare(other));

const listed = (commits: Commits): readonly string[] =>
  PATHS.flatMap((path) =>
    commits[path] === null ? [] : [`${path} ${commits[path]}`],
  );

const LAWS = {
  from: 'each checkout starts where the first turn that saw it started',
  to: 'each checkout ends where the last turn that reported its end left it',
} as const;

oracleProperty({
  id: 'work-hold-heads',
  law: {
    statement:
      'A hold that ends names, for each checkout, the commit that the first of its turns to report a start began at, and the commit that the last of its turns to report an end left it at. The order is that of the turns, not that of the reports. It leaves out a commit that no turn reported, and whatever a run that is not a turn of it reported.',
    authority:
      "hold.entity.spec.ts: 'runs from where its first turn started to where its newest turn that reported heads ended', 'takes each checkout from the first turn that saw it to the newest turn that ended it' and 'knows no end commits when no turn reported them'.",
    limits:
      'Three turns and two checkouts; a run reports each of its checkouts once.',
  },
  owns: [
    'src/contexts/work/domain/entities/hold.entity.ts#Hold.ended',
    'src/contexts/work/domain/entities/hold.entity.ts#firstPerCheckout',
    'src/contexts/work/domain/entities/hold.entity.ts#lastPerCheckout',
  ],
  histories: HISTORIES,
  label: ({ reports, come }) =>
    [
      ...reports.map(
        ({ api, docs }, index) =>
          `turn ${String(index + 1)} says ${api} of api and ${docs} of docs`,
      ),
      `reports come ${come}`,
    ].join('; '),
  model: ({ reports }) => {
    const from: Record<Path, string | null> = { api: null, docs: null };
    const to: Record<Path, string | null> = { api: null, docs: null };

    for (const path of PATHS) {
      for (const [index, report] of reports.entries()) {
        if (report[path] === 'its start' || report[path] === 'both') {
          from[path] ??= String(index + 1);
        }
        if (report[path] === 'its end' || report[path] === 'both') {
          to[path] = ['b', 'c', 'd'][index] ?? null;
        }
      }
    }

    return { from: listed(from), to: listed(to) };
  },
  driver: noting<History>(({ reports, come }, observe) => {
    const turnHeads = [
      turnHeadsOf(FROM, { api: 'both', docs: 'both' }),
      ...TURNS.flatMap((run, index) => {
        const report = itemAt(reports, index);

        return report === undefined ? [] : [turnHeadsOf(run, report)];
      }),
    ];
    const hold = TURNS.reduce(
      (held, run) => held.withTurn(RunId.of(run)),
      Hold.start({
        id: HoldId.of('hold_1'),
        by: UserId.of('user_ada'),
        stationId: StationId.of('build'),
        from: RunId.of(FROM),
        at: NOW,
      }),
    ).ended({
      end: 'continue',
      verdict: null,
      turnHeads: come === 'in order' ? turnHeads : [...turnHeads].reverse(),
      at: NOW,
    });

    observe('from', commitsOf(hold.fromHeads));
    observe('to', commitsOf(hold.toHeads));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('from', LAWS.from, seen(observations, 'from'), expected.from) ??
    differs('to', LAWS.to, seen(observations, 'to'), expected.to) ??
    pass,
  calibrations: [
    {
      name: 'the line’s own run counts',
      law: LAWS.from,
      history: { enumerated: 0 },
      corrupt: saying('from', ['api 0', 'docs 0']),
    },
    {
      name: 'an end that no turn reported',
      law: LAWS.to,
      history: { enumerated: 0 },
      corrupt: saying('to', ['api b']),
    },
  ],
});
