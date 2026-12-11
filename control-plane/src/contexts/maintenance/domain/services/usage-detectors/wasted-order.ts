import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  type RunDigest,
  type WastedLookup,
  wastedLookupKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { digestedRunsOf } from '@maintenance/domain/services/digested-runs';
import {
  counted,
  cut,
  medianOf,
  plural,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import { moneyOf } from '@maintenance/domain/services/usage-detectors/money';
import { agentConfigOf } from '@maintenance/domain/services/usage-detectors/usage-detection';
import type { RecordedRunsRead } from '@maintenance/domain/value-objects/digest-read';
import {
  type FindingProse,
  type ProsePart,
  station as stationPart,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import {
  addedCosts,
  type SpentCost,
} from '@maintenance/domain/value-objects/run-trail';
import {
  DAY_MS,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_FINDING_EXAMPLES,
  type UsageFact,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageStation } from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import type {
  RunWastedLookups,
  WastedLookupsRead,
} from '@maintenance/domain/value-objects/wasted-lookups-run';
import { firstOf } from '@shared-kernel/domain/item-at';

const DETECTOR = 'wasted-order';

const RULE = USAGE_DETECTOR_RULES[DETECTOR];

export const WASTED_ORDER_WINDOW_RUNS = 30;

export const WASTED_ORDER_RECENT_WITHIN_MS = 14 * DAY_MS;

export const WASTED_ORDER_SHARE_PERCENT = 50;

export const WASTED_ORDER_SETTLE_PERCENT = 50;

export const WASTED_ORDER_SETTLE_WITHIN_MS = 28 * DAY_MS;

export const WASTED_ORDER_MOST_FOUND = 5;

const MAX_SHOWN_KEY = 80;

const PERCENT = 100;

export const keepsWastedLookupsFor = (retentionMs: number): boolean =>
  retentionMs >= WASTED_ORDER_RECENT_WITHIN_MS &&
  retentionMs >= WASTED_ORDER_SETTLE_WITHIN_MS;

interface MeasuredRun extends RunWastedLookups {
  readonly pairs: readonly WastedLookup[];
}

interface ShownPair {
  readonly key: string;
  readonly runs: readonly MeasuredRun[];
}

export const runWastedLookupsOf = (
  digests: readonly RunDigest[],
): readonly WastedLookup[] | null => {
  const read = [...digests]
    .sort((a, b) => a.attempt - b.attempt)
    .flatMap((each) => (each.wastedLookups ? [each.wastedLookups] : []));

  if (read.length === 0) {
    return null;
  }

  const byKey = new Map<string, WastedLookup>();

  for (const pair of read.flatMap((each) => each.pairs)) {
    const key = wastedLookupKeyOf(pair);

    if (!byKey.has(key)) {
      byKey.set(key, pair);
    }
  }

  return [...byKey.values()];
};

export const wastedLookupsReadOf = (
  recorded: RecordedRunsRead,
  since: Date,
): WastedLookupsRead => {
  const read = digestedRunsOf(recorded, { since, shape: RULE.digestShape });

  if (read.kind !== 'read') {
    return read;
  }

  return {
    kind: 'read',
    runs: read.runs.map(({ run, digests }) => ({
      runId: run.runId,
      taskId: run.taskId,
      beganAt: run.beganAt,
      agentFingerprint: run.agentFingerprint,
      pairs: runWastedLookupsOf(digests),
    })),
  };
};

export const wastedLookupsReadSince = (
  now: Date,
  fixingSince: readonly Date[],
): Date =>
  new Date(
    Math.min(
      now.getTime() - WASTED_ORDER_RECENT_WITHIN_MS,
      ...fixingSince.map((each) => each.getTime()),
    ),
  );

const inStartOrder = <Run extends RunWastedLookups>(
  runs: readonly Run[],
): Run[] =>
  [...runs].sort(
    (a, b) =>
      a.beganAt.getTime() - b.beganAt.getTime() ||
      a.runId.value.localeCompare(b.runId.value),
  );

const measured = (runs: readonly RunWastedLookups[]): MeasuredRun[] =>
  runs.flatMap((each) => (each.pairs ? [{ ...each, pairs: each.pairs }] : []));

const tasksOf = (runs: readonly RunWastedLookups[]): number =>
  new Set(runs.map((each) => each.taskId.value)).size;

const meetsEvidence = (runs: readonly RunWastedLookups[]): boolean =>
  runs.length >= RULE.evidence.runs && tasksOf(runs) >= RULE.evidence.tasks;

const percentOf = (count: number, of: number): number => (count / of) * PERCENT;

const pairIn = (run: MeasuredRun, key: string): WastedLookup | undefined =>
  run.pairs.find((each) => wastedLookupKeyOf(each) === key);

const shownPairsOf = (runs: readonly MeasuredRun[]): ShownPair[] => {
  const byKey = new Map<string, MeasuredRun[]>();

  for (const run of runs) {
    for (const key of new Set(run.pairs.map(wastedLookupKeyOf))) {
      byKey.set(key, [...(byKey.get(key) ?? []), run]);
    }
  }

  return [...byKey.entries()]
    .map(([key, shown]) => ({ key, runs: shown }))
    .sort(
      (a, b) => b.runs.length - a.runs.length || a.key.localeCompare(b.key),
    );
};

const lookupOf = (pair: WastedLookup): string =>
  pair.lookupKind === 'read'
    ? pair.lookupTarget
    : `${pair.lookupTool} "${pair.lookupTarget}"`;

const lookingOf = (pair: WastedLookup): string =>
  `${pair.lookupKind} ${lookupOf(pair)}`;

const laterOf = (pair: WastedLookup): string =>
  pair.laterKey === null
    ? pair.laterTool
    : `${pair.laterTool} ${cut(pair.laterKey, MAX_SHOWN_KEY)}`;

const knownCostsOf = (
  pairs: readonly WastedLookup[],
): {
  readonly costs: readonly SpentCost[];
  readonly currency: string;
} | null => {
  const costs = pairs.flatMap((each) => (each.cost ? [each.cost] : []));
  const currencies = new Set(costs.map((each) => each.currency));
  const currency = firstOf([...currencies]);

  return costs.length === 0 || currencies.size !== 1 || currency === undefined
    ? null
    : { costs, currency };
};

const medianAmountOf = (costs: readonly SpentCost[]): number => {
  const amounts = costs.map((each) => each.amount).sort((a, b) => a - b);
  const middle = Math.floor(amounts.length / 2);

  return amounts.length % 2 === 1
    ? (amounts[middle] ?? 0)
    : ((amounts[middle - 1] ?? 0) + (amounts[middle] ?? 0)) / 2;
};

const costFactOf = (pairs: readonly WastedLookup[]): UsageFact[] => {
  const known = knownCostsOf(pairs);

  if (known === null) {
    return [];
  }

  const total = addedCosts(known.costs);

  return [
    {
      label: 'Cost between the lookup and the later call',
      value: `${moneyOf(medianAmountOf(known.costs), known.currency)} per run, median over ${counted(known.costs.length, 'run', 'runs')}${total ? `, ${moneyOf(total.amount, total.currency)} in all` : ''}`,
    },
  ];
};

const unmeasuredFactOf = (input: {
  readonly measured: number;
  readonly read: number;
}): UsageFact[] =>
  input.read === input.measured
    ? []
    : [
        {
          label: 'Runs not read',
          value: `${input.read - input.measured} of ${input.read} runs could not be read, left out`,
        },
      ];

const exampleNoteOf = (pair: WastedLookup): string => {
  const cost = pair.cost
    ? ` and ${moneyOf(pair.cost.amount, pair.cost.currency)}`
    : '';
  const did = pair.lookupKind === 'read' ? 'Read' : 'Searched';

  return `${did} ${lookupOf(pair)} at step ${pair.lookupStep}, then ${laterOf(pair)} named it at step ${pair.laterStep}, after ${counted(pair.calls, 'call', 'calls')}${cost}`;
};

const lookupProseOf = (pair: WastedLookup, runs: 'one' | 'many'): ProsePart[] =>
  pair.lookupKind === 'read'
    ? [text(runs === 'one' ? 'reads ' : 'read '), value(pair.lookupTarget)]
    : [
        text(runs === 'one' ? 'searches for ' : 'search for '),
        value(pair.lookupTarget),
        text(' with '),
        value(pair.lookupTool),
      ];

const spentProseOf = (pairs: readonly WastedLookup[]): ProsePart[] => {
  const known = knownCostsOf(pairs);
  const calls = medianOf(pairs.map((each) => each.calls));

  return [
    text('The median run makes '),
    value(calls),
    text(
      ` ${plural(calls, 'call', 'calls')} between the lookup and the later call.`,
    ),
    ...(known === null
      ? []
      : [
          text(plural(calls, ' This call costs ', ' These calls cost ')),
          value(moneyOf(medianAmountOf(known.costs), known.currency)),
          text(' in the median run.'),
        ]),
  ];
};

const proseOf = (input: {
  station: UsageStation;
  runs: readonly MeasuredRun[];
  shown: ShownPair;
  pair: WastedLookup;
  pairs: readonly WastedLookup[];
  read: number;
  threshold: number;
  share: number;
  which: string;
}): FindingProse => {
  const { pair, shown, threshold } = input;
  const left = input.read - input.runs.length;
  const tasks = tasksOf(shown.runs);

  return {
    headline: `${input.station.name} runs look up what a later call gives them`,
    paragraphs: [
      [
        value(shown.runs.length),
        text(` of ${input.which} at `),
        stationPart(input.station),
        text(' '),
        ...lookupProseOf(pair, shown.runs.length === 1 ? 'one' : 'many'),
        text(' first. A later call to '),
        value(laterOf(pair)),
        text(' gives the same thing. That is '),
        value(`${input.share}%`),
        text(' of the runs, on '),
        value(tasks),
        text(` ${plural(tasks, 'task', 'tasks')}. The limit is `),
        value(`${threshold}%`),
        text(' of the runs.'),
        ...(left > 0
          ? [
              text(' '),
              value(left),
              text(
                ` more ${plural(left, 'run', 'runs')} could not be read, so the share leaves ${plural(left, 'it', 'them')} out.`,
              ),
            ]
          : []),
      ],
      spentProseOf(input.pairs),
    ],
    share: null,
    proposal: [
      text('Change the station prompt so that the agents call '),
      value(laterOf(pair)),
      text(' first, before they '),
      ...lookupProseOf(pair, 'many'),
      text('.'),
    ],
    examplesLead: 'Runs that looked up first',
  };
};

const findingOf = (input: {
  station: UsageStation;
  runs: readonly MeasuredRun[];
  shown: ShownPair;
  read: number;
  threshold: number;
  afterFix: boolean;
}): UsageFinding => {
  const { station, runs, shown, threshold } = input;
  const pairs = shown.runs.flatMap((each) => {
    const pair = pairIn(each, shown.key);

    return pair ? [pair] : [];
  });
  const latest = [...shown.runs]
    .sort(
      (a, b) =>
        b.beganAt.getTime() - a.beganAt.getTime() ||
        b.runId.value.localeCompare(a.runId.value),
    )
    .filter(
      (each, index, all) =>
        all.findIndex((other) => other.taskId.equals(each.taskId)) === index,
    );
  const [top] = latest;
  const pair = pairIn(top, shown.key) ?? pairs[0];
  const share = Math.round(percentOf(shown.runs.length, runs.length));
  const which = input.afterFix
    ? `the ${counted(runs.length, 'run', 'runs')} after the change`
    : `the last ${counted(runs.length, 'run', 'runs')}`;
  const calls = pairs.map((each) => each.calls);

  return UsageFinding.found({
    detector: DETECTOR,
    stationId: station.id,
    subject: shown.key,
    summary: `${station.name} runs ${lookingOf(pair)} before ${laterOf(pair)} names it, in ${share}% of ${which}`,
    proposal: `Change the station prompt so that the agents call ${laterOf(pair)} first, before they ${lookingOf(pair)}`,
    measure: {
      value: share,
      threshold,
      unit: '% of runs',
      currency: null,
    },
    runs: runs.length,
    tasks: tasksOf(runs),
    from: runs[0].beganAt,
    to: runs[runs.length - 1].beganAt,
    agentFingerprint: agentConfigOf(runs),
    facts: [
      { label: 'Lookup', value: lookupOf(pair) },
      { label: 'Named later by', value: laterOf(pair) },
      {
        label: 'Runs that show it',
        value: `${shown.runs.length} of ${which}, on ${counted(tasksOf(shown.runs), 'task', 'tasks')}`,
      },
      {
        label: 'Calls between the lookup and the later call',
        value: `${medianOf(calls)} per run, median, ${calls.reduce((sum, each) => sum + each, 0)} in all`,
      },
      ...costFactOf(pairs),
      ...unmeasuredFactOf({ measured: runs.length, read: input.read }),
    ],
    prose: proseOf({
      station,
      runs,
      shown,
      pair,
      pairs,
      read: input.read,
      threshold,
      share,
      which,
    }),
    examples: latest.slice(0, MAX_FINDING_EXAMPLES).flatMap((each) => {
      const own = pairIn(each, shown.key);

      return own
        ? [
            {
              runId: each.runId,
              taskId: each.taskId,
              beganAt: each.beganAt,
              note: exampleNoteOf(own),
              output: own.example,
              steps: [own.lookupStep, own.laterStep],
            },
          ]
        : [];
    }),
    namedTasks: [],
  });
};

const foundIn = (
  runs: readonly MeasuredRun[],
  threshold: number,
): ShownPair[] =>
  shownPairsOf(runs).filter(
    (each) =>
      percentOf(each.runs.length, runs.length) >= threshold &&
      tasksOf(each.runs) >= RULE.evidence.tasks,
  );

type WastedOrderFindings =
  | { readonly kind: 'measured'; readonly findings: readonly UsageFinding[] }
  | { readonly kind: 'unmeasured' };

export const wastedOrderFindings = (input: {
  station: UsageStation;
  read: WastedLookupsRead;
  now: Date;
}): WastedOrderFindings => {
  const { read, now } = input;

  if (read.kind !== 'read') {
    return { kind: 'unmeasured' };
  }

  const since = now.getTime() - WASTED_ORDER_RECENT_WITHIN_MS;
  const inWindow = inStartOrder(
    read.runs.filter(
      (each) =>
        each.beganAt.getTime() >= since &&
        each.beganAt.getTime() <= now.getTime(),
    ),
  );
  const recent = measured(inWindow).slice(-WASTED_ORDER_WINDOW_RUNS);
  const first = firstOf(recent);

  if (first === undefined || !meetsEvidence(recent)) {
    return { kind: 'measured', findings: [] };
  }

  const readRuns = inWindow.filter(
    (each) => each.beganAt.getTime() >= first.beganAt.getTime(),
  ).length;

  return {
    kind: 'measured',
    findings: foundIn(recent, WASTED_ORDER_SHARE_PERCENT)
      .slice(0, WASTED_ORDER_MOST_FOUND)
      .map((shown) =>
        findingOf({
          station: input.station,
          runs: recent,
          shown,
          read: readRuns,
          threshold: WASTED_ORDER_SHARE_PERCENT,
          afterFix: false,
        }),
      ),
  };
};

const settleWindowOf = (runs: readonly MeasuredRun[]): MeasuredRun[] | null => {
  const tasks = new Set<string>();

  for (const [index, each] of runs.entries()) {
    tasks.add(each.taskId.value);

    if (index + 1 >= RULE.settle.runs && tasks.size >= RULE.evidence.tasks) {
      return runs.slice(0, index + 1);
    }
  }

  return null;
};

const waitingOf = (
  counted: readonly MeasuredRun[],
  onNewConfig: boolean,
): UsageSettlingProgress => {
  if (counted.length >= RULE.settle.runs) {
    return { runs: RULE.settle.runs, tasks: null, waitingFor: 'another-task' };
  }

  return {
    runs: counted.length,
    tasks: null,
    waitingFor: onNewConfig ? 'runs-on-new-config' : 'runs',
  };
};

export const wastedOrderSettling = (input: {
  station: UsageStation;
  finding: UsageFinding;
  read: WastedLookupsRead;
  progress: UsageSettlingProgress;
  fixingSince: Date;
  now: Date;
}): UsageSettling => {
  const { finding, read, fixingSince } = input;
  const bound = fixingSince.getTime() + WASTED_ORDER_SETTLE_WITHIN_MS;
  const over = input.now.getTime() >= bound;

  if (read.kind !== 'read') {
    return over
      ? { kind: 'incomparable' }
      : { kind: 'waiting', progress: input.progress };
  }

  const oldConfig = finding.agentFingerprint;
  const inWindow = inStartOrder(
    read.runs.filter(
      (each) =>
        each.beganAt.getTime() > fixingSince.getTime() &&
        each.beganAt.getTime() <= bound &&
        (oldConfig === null ||
          (each.agentFingerprint !== null &&
            each.agentFingerprint !== oldConfig)),
    ),
  );
  const counted = measured(inWindow);
  const window = settleWindowOf(counted);

  if (!window) {
    return over
      ? { kind: 'incomparable' }
      : {
          kind: 'waiting',
          progress: waitingOf(counted, oldConfig !== null),
        };
  }

  const key = finding.subject;

  if (key === null) {
    return { kind: 'incomparable' };
  }

  const shown = window.filter((each) => pairIn(each, key) !== undefined);

  if (percentOf(shown.length, window.length) < WASTED_ORDER_SETTLE_PERCENT) {
    return { kind: 'under' };
  }

  const last = window[window.length - 1];

  return {
    kind: 'over',
    finding: findingOf({
      station: input.station,
      runs: window,
      shown: { key, runs: shown },
      read: inWindow.filter(
        (each) => each.beganAt.getTime() <= last.beganAt.getTime(),
      ).length,
      threshold: WASTED_ORDER_SETTLE_PERCENT,
      afterFix: true,
    }),
  };
};
