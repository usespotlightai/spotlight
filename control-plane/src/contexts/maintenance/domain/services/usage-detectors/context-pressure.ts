import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  counted,
  plural,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import { tokensOf } from '@maintenance/domain/services/usage-detectors/tokens';
import {
  agentConfigOf,
  inStartOrder,
  onSettleScope,
  settleWaitingOf,
  settleWindowOf,
  tasksOf,
  type UsageDetection,
} from '@maintenance/domain/services/usage-detectors/usage-detection';
import {
  type FindingProse,
  listedParts,
  type ProsePart,
  station as stationPart,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_FINDING_EXAMPLES,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  RunContext,
  UsageRun,
  UsageStation,
} from '@maintenance/domain/value-objects/usage-run';

const DAY_MS = 24 * 60 * 60 * 1000;

// Harnesses report the model's whole context window, but part of it is held back for the model's answer: Claude Code on a 200k window with a 64k output limit fails with "Prompt is too long" once the prompt passes about 136k tokens, 68% of the window. No harness reports that reserve, so the bar sits below the smallest usable share seen, and a run that overflowed counts as full.
export const CONTEXT_PRESSURE_USE = 0.6;

const CONTEXT_PRESSURE_RECENT_RUNS = 10;

export const CONTEXT_PRESSURE_RECENT_WITHIN_MS = 14 * DAY_MS;

const CONTEXT_PRESSURE_SHARE = 0.5;

const CONTEXT_PRESSURE_SETTLE_OVER_RUNS = 3;

const RULE = USAGE_DETECTOR_RULES['context-pressure'];

const EVIDENCE = RULE.evidence;

const CONTEXT_PRESSURE_SETTLE_RUNS = RULE.settle.runs;

const CONTEXT_PRESSURE_SETTLE_READ = {
  runs: CONTEXT_PRESSURE_SETTLE_RUNS * 5,
  cap: CONTEXT_PRESSURE_SETTLE_RUNS * 20,
};

const UNIT = `percent of runs over ${CONTEXT_PRESSURE_USE * 100}% of the context window`;

const PROPOSAL =
  'Split the station, shorten its prompt, or move detail into a skill';

interface MeasuredRun extends UsageRun {
  readonly context: RunContext;
}

const readOf = (
  context: RunContext,
): { readonly tokens: number; readonly window: number } | null =>
  context.tokens !== null && context.window !== null && context.window > 0
    ? { tokens: context.tokens, window: context.window }
    : null;

// A run counts when its use is known: from a reading, or full because it overflowed, even before any reading.
const measured = (runs: readonly UsageRun[]): MeasuredRun[] =>
  runs.flatMap((each) =>
    each.context !== null &&
    (each.context.overflowed || readOf(each.context) !== null)
      ? [{ ...each, context: each.context }]
      : [],
  );

const useOf = (run: MeasuredRun): number => {
  const read = readOf(run.context);

  return run.context.overflowed || !read ? 1 : read.tokens / read.window;
};

const overflowedOf = (runs: readonly MeasuredRun[]): number =>
  runs.filter((each) => each.context.overflowed).length;

const verdictOf = (succeeded: boolean | null): string => {
  if (succeeded === null) {
    return 'no verdict yet';
  }

  return succeeded ? 'succeeded' : 'did not succeed';
};

const useNoteOf = (run: MeasuredRun): string => {
  const read = readOf(run.context);

  if (!read) {
    return 'Overflowed its context window before any reading';
  }

  return run.context.overflowed
    ? `Overflowed its ${tokensOf(read.window)} token context window`
    : `${percentOf(useOf(run))}% of a ${tokensOf(read.window)} token context window`;
};

const highestOf = (run: MeasuredRun): string => {
  const read = readOf(run.context);

  if (!read) {
    return 'Overflowed before any reading';
  }

  return run.context.overflowed
    ? `Overflowed, last read at ${tokensOf(read.tokens)} of ${tokensOf(read.window)} tokens`
    : `${percentOf(useOf(run))}%, ${tokensOf(read.tokens)} of ${tokensOf(read.window)} tokens`;
};

const overOf = (runs: readonly MeasuredRun[]): number =>
  runs.filter((each) => useOf(each) >= CONTEXT_PRESSURE_USE).length;

const percentOf = (share: number): number => Math.round(share * 100);

const medianOf = (runs: readonly MeasuredRun[]): number => {
  const uses = runs.map(useOf).sort((a, b) => a - b);
  const middle = Math.floor(uses.length / 2);

  return uses.length % 2 === 1
    ? uses[middle]
    : (uses[middle - 1] + uses[middle]) / 2;
};

const byUse = (a: MeasuredRun, b: MeasuredRun): number =>
  useOf(b) - useOf(a) || a.runId.value.localeCompare(b.runId.value);

const windowSizesOf = (runs: readonly MeasuredRun[]): number[] =>
  [
    ...new Set(
      runs.flatMap((each) => {
        const read = readOf(each.context);

        return read ? [read.window] : [];
      }),
    ),
  ].sort((a, b) => a - b);

const modelNamesOf = (runs: readonly MeasuredRun[]): string[] =>
  [
    ...new Set(
      runs.flatMap((each) => (each.model === null ? [] : [each.model])),
    ),
  ].sort((a, b) => a.localeCompare(b));

const windowsOf = (runs: readonly MeasuredRun[]): string => {
  const windows = windowSizesOf(runs);

  return windows.length === 0
    ? 'Not reported'
    : windows.map((each) => `${tokensOf(each)} tokens`).join(', ');
};

const modelsOf = (runs: readonly MeasuredRun[]): string => {
  const models = modelNamesOf(runs);

  return models.length === 0 ? 'Not reported' : models.join(', ');
};

const highestProseOf = (run: MeasuredRun): ProsePart[] => {
  const read = readOf(run.context);

  if (!read) {
    return [text('The fullest run overflowed its window before any reading.')];
  }

  return run.context.overflowed
    ? [
        text('The fullest run overflowed its window. Its last reading was '),
        value(tokensOf(read.tokens)),
        text(' of '),
        value(tokensOf(read.window)),
        text(' tokens.'),
      ]
    : [
        text('The fullest run used '),
        value(`${percentOf(useOf(run))}%`),
        text(' of its window, '),
        value(tokensOf(read.tokens)),
        text(' of '),
        value(tokensOf(read.window)),
        text(' tokens.'),
      ];
};

const SHOWN_SETUP = 3;

const setupListOf = <T>(
  items: readonly T[],
  partOf: (item: T) => ProsePart,
  lead: { one: string; many: string; capped: (count: number) => string },
  after: string,
): ProsePart[] => {
  if (items.length === 0) {
    return [];
  }

  const shown = items.slice(0, SHOWN_SETUP).map((each) => [partOf(each)]);

  if (items.length > SHOWN_SETUP) {
    return [
      text(lead.capped(items.length)),
      ...listedParts(shown),
      text(after),
    ];
  }

  return [
    text(plural(items.length, lead.one, lead.many)),
    ...listedParts(shown),
    text(after),
  ];
};

const setupProseOf = (runs: readonly MeasuredRun[]): ProsePart[] => [
  ...setupListOf(
    windowSizesOf(runs),
    (each) => value(tokensOf(each)),
    {
      one: ' The context window is ',
      many: ' The context windows are ',
      capped: (count) =>
        ` The runs use ${count} context window sizes, for example `,
    },
    ' tokens.',
  ),
  ...setupListOf(
    modelNamesOf(runs),
    (each) => value(each),
    {
      one: ' The runs use ',
      many: ' The runs use ',
      capped: (count) => ` The runs use ${count} models, for example `,
    },
    '.',
  ),
];

const proseOf = (input: {
  station: UsageStation;
  runs: readonly MeasuredRun[];
  threshold: number;
  over: number;
  overflowed: number;
  median: number;
  highest: MeasuredRun;
  which: string;
}): FindingProse => {
  const { station, runs, over, overflowed } = input;
  const use = `${CONTEXT_PRESSURE_USE * 100}%`;

  return {
    headline: `${station.name} runs often use ${use} or more of the context window`,
    paragraphs: [
      [
        text('At '),
        stationPart(station),
        text(', '),
        value(over),
        text(` of ${input.which} used ${use} or more of the context window.`),
        ...(overflowed > 0
          ? [
              text(' '),
              value(overflowed),
              text(' of them overflowed the window.'),
            ]
          : []),
        text(' The median use is '),
        value(`${input.median}%`),
        text('. The limit is '),
        value(`${input.threshold}%`),
        text(' of the runs.'),
      ],
      [...highestProseOf(input.highest), ...setupProseOf(runs)],
    ],
    share: {
      part: 'Context used',
      rest: 'Free',
      percent: Math.min(input.median, 100),
    },
    proposal: [text(`${PROPOSAL}.`)],
    examplesLead: 'Fullest runs',
  };
};

interface Measured {
  readonly runs: readonly MeasuredRun[];
  readonly threshold: number;
  readonly afterFix: boolean;
}

const findingOf = (station: UsageStation, measure: Measured): UsageFinding => {
  const { runs } = measure;
  const over = overOf(runs);
  const overflowed = overflowedOf(runs);
  const median = `${percentOf(medianOf(runs))}%`;
  const [highest] = [...runs].sort(byUse);
  const which = measure.afterFix
    ? `the ${counted(runs.length, 'run', 'runs')} after the fix`
    : `the last ${counted(runs.length, 'run', 'runs')}`;

  return UsageFinding.found({
    detector: 'context-pressure',
    stationId: station.id,
    subject: null,
    proposal: PROPOSAL,
    summary: `${station.name} used ${CONTEXT_PRESSURE_USE * 100}% or more of the context window on ${over} of ${which}${overflowed > 0 ? ` (${overflowed} overflowed it)` : ''}, with a median of ${median}`,
    measure: {
      value: percentOf(over / runs.length),
      threshold: measure.threshold,
      unit: UNIT,
      currency: null,
    },
    runs: runs.length,
    tasks: tasksOf(runs),
    from: runs[0].beganAt,
    to: runs[runs.length - 1].beganAt,
    agentFingerprint: agentConfigOf(runs),
    facts: [
      {
        label: `Runs over ${CONTEXT_PRESSURE_USE * 100}% of the context window`,
        value: `${over} of ${runs.length}`,
      },
      ...(overflowed > 0
        ? [
            {
              label: 'Runs that overflowed the context window',
              value: `${overflowed} of ${runs.length}`,
            },
          ]
        : []),
      { label: 'Median context use', value: median },
      { label: 'Highest context use', value: highestOf(highest) },
      { label: 'Context window', value: windowsOf(runs) },
      { label: 'Model', value: modelsOf(runs) },
    ],
    prose: proseOf({
      station,
      runs,
      threshold: measure.threshold,
      over,
      overflowed,
      median: percentOf(medianOf(runs)),
      highest,
      which,
    }),
    examples: [...runs]
      .sort(byUse)
      .slice(0, MAX_FINDING_EXAMPLES)
      .map((each) => ({
        runId: each.runId,
        taskId: each.taskId,
        beganAt: each.beganAt,
        note: `${useNoteOf(each)}, ${verdictOf(each.succeeded)}`,
        output: null,
        steps: [],
      })),
    namedTasks: [],
  });
};

export const contextPressureFinding = (input: {
  station: UsageStation;
  runs: readonly UsageRun[];
  now: Date;
}): UsageFinding | null => {
  const since = input.now.getTime() - CONTEXT_PRESSURE_RECENT_WITHIN_MS;
  const runs = measured(inStartOrder(input.runs))
    .filter((each) => each.beganAt.getTime() >= since)
    .slice(-CONTEXT_PRESSURE_RECENT_RUNS);

  if (runs.length < EVIDENCE.runs || tasksOf(runs) < EVIDENCE.tasks) {
    return null;
  }

  if (overOf(runs) < runs.length * CONTEXT_PRESSURE_SHARE) {
    return null;
  }

  return findingOf(input.station, {
    runs,
    threshold: percentOf(CONTEXT_PRESSURE_SHARE),
    afterFix: false,
  });
};

export const contextPressureSettling: UsageDetection['settling'] = (
  input,
): UsageSettling => {
  const { scope } = input;
  const qualifying =
    scope === null
      ? []
      : onSettleScope(measured(inStartOrder(input.afterFix)), scope);
  const window = settleWindowOf(qualifying, {
    runs: CONTEXT_PRESSURE_SETTLE_RUNS,
    tasks: EVIDENCE.tasks,
  });

  if (!window) {
    return {
      kind: 'waiting',
      progress: settleWaitingOf(
        qualifying.length,
        CONTEXT_PRESSURE_SETTLE_RUNS,
        scope,
      ),
    };
  }

  const next = window.slice(0, CONTEXT_PRESSURE_SETTLE_RUNS);

  if (overOf(next) < CONTEXT_PRESSURE_SETTLE_OVER_RUNS) {
    return { kind: 'under' };
  }

  return {
    kind: 'over',
    finding: findingOf(input.station, {
      runs: next,
      threshold: percentOf(
        CONTEXT_PRESSURE_SETTLE_OVER_RUNS / CONTEXT_PRESSURE_SETTLE_RUNS,
      ),
      afterFix: true,
    }),
  };
};

export const contextPressure: UsageDetection = {
  read: {
    kept: 'context-known',
    undecided: 'kept-when-overflowed',
    settle: CONTEXT_PRESSURE_SETTLE_READ,
    latest: () => CONTEXT_PRESSURE_RECENT_RUNS,
  },
  findings: (input) => {
    const finding = contextPressureFinding(input);

    return finding ? [finding] : [];
  },
  settling: contextPressureSettling,
  removed: () => false,
};
