// What the runs of a station show of a merged fix of its config.
//
//   the fix changed a skill; a run uses another prompt      // → not changed: that is another part
//   it changed a skill and the prompt; a run has the skill  // → not changed until a run has the prompt too
import {
  configFixFeedsOf,
  configFixOutcomeOf,
} from '@maintenance/domain/services/config-fix';
import type { RunConfig } from '@maintenance/domain/value-objects/run-config';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen, sequences } from './histories';

const HOUR_MS = 60 * 60_000;
const MERGED = new Date('2026-12-01T00:00:00.000Z');
const TAKES_EFFECT_MS = 3 * 24 * HOUR_MS;

type Part = 'skill:grafana' | 'skill:tidepool' | 'prompt' | 'settings';

const EVERY_PART = [
  'prompt',
  'settings',
  'skill:grafana',
  'skill:tidepool',
] as const satisfies readonly Part[];

// What each file of a fix can change: the runs must show at least one of it. Null: it could be anything.
const FILES = {
  'skills/core/tidepool/SKILL.md': ['skill:tidepool'],
  'skills/core/tidepool/notes/a.txt': ['skill:tidepool'],
  'skills/core/grafana/SKILL.md': ['skill:grafana'],
  'prompts/implementation.md': ['prompt'],
  'line.tf': EVERY_PART,
  'skills/other/SKILL.md': null,
  'terraform.tfvars': null,
} as const satisfies Record<string, readonly Part[] | null>;

type File = keyof typeof FILES;

const FILE_NAMES = [
  'skills/core/tidepool/SKILL.md',
  'skills/core/tidepool/notes/a.txt',
  'skills/core/grafana/SKILL.md',
  'prompts/implementation.md',
  'line.tf',
  'skills/other/SKILL.md',
  'terraform.tfvars',
] as const satisfies readonly File[];

const partsOf = (file: File): readonly Part[] | null => FILES[file];

const skill = (key: string, version: string) => ({ key, hash: version });

const OLD: RunConfig = {
  prompt: 'Implement the task.',
  skills: [skill('tidepool', 'old'), skill('grafana', 'old')],
  settings: 'opus',
};

// The config of a run since the merge, and which parts of it are not those from before.
const CONFIGS = {
  old: { config: OLD, moved: [] },
  'another tidepool': {
    config: {
      ...OLD,
      skills: [skill('tidepool', 'new'), skill('grafana', 'old')],
    },
    moved: ['skill:tidepool'],
  },
  'no grafana': {
    config: { ...OLD, skills: [skill('tidepool', 'old')] },
    moved: ['settings', 'skill:grafana'],
  },
  'skills in another order': {
    config: {
      ...OLD,
      skills: [skill('grafana', 'old'), skill('tidepool', 'old')],
    },
    moved: [],
  },
  'another prompt': {
    config: { ...OLD, prompt: 'Implement it well.' },
    moved: ['prompt'],
  },
  'another model': {
    config: { ...OLD, settings: 'sonnet' },
    moved: ['settings'],
  },
} as const satisfies Record<
  string,
  { readonly config: RunConfig; readonly moved: readonly Part[] }
>;

type Config = keyof typeof CONFIGS;

const movedIn = (config: Config): readonly Part[] => CONFIGS[config].moved;

// Late: it began when the fix must show, else just before. Lost: Spotlight no longer has the parts of the config, only
// its fingerprint, which moved.
const RUNS = {
  'old, soon': { config: 'old', late: false },
  'old, late': { config: 'old', late: true },
  'another tidepool, soon': { config: 'another tidepool', late: false },
  'other order, late': { config: 'skills in another order', late: true },
  'no grafana, late': { config: 'no grafana', late: true },
  'another prompt, soon': { config: 'another prompt', late: false },
  'another model, late': { config: 'another model', late: true },
  'lost, soon': { config: 'lost', late: false },
  'lost, late': { config: 'lost', late: true },
  'nothing kept, late': { config: 'nothing kept', late: true },
} as const satisfies Record<
  string,
  { readonly config: Config | 'lost' | 'nothing kept'; readonly late: boolean }
>;

type Run = keyof typeof RUNS;

const RUN_NAMES = [
  'old, soon',
  'old, late',
  'another tidepool, soon',
  'other order, late',
  'no grafana, late',
  'another prompt, soon',
  'another model, late',
  'lost, soon',
  'lost, late',
  'nothing kept, late',
] as const satisfies readonly Run[];

const isLate = (run: Run): boolean => RUNS[run].late;

const configOf = (run: Run): Config | 'lost' | 'nothing kept' =>
  RUNS[run].config;

type Before = 'known' | 'lost' | 'none';

const nameOf = (part: Part) =>
  part.startsWith('skill:')
    ? { kind: 'skill', key: part.slice('skill:'.length) }
    : { kind: part };

// What the files feed, each set of parts once and in one order, whatever the order of the files.
const feedsOf = (files: readonly File[] | null) => {
  const fed = (files ?? []).map(partsOf);

  return fed.includes(null)
    ? null
    : [['prompt'], EVERY_PART, ['skill:grafana'], ['skill:tidepool']]
        .filter((feed) => fed.some((parts) => parts?.join() === feed.join()))
        .map((feed) => feed.join());
};

const FIXES: readonly (readonly File[] | null)[] = [
  null,
  ...orders(FILE_NAMES).filter((files) => files.length <= 2),
];

oracleProperty({
  id: 'maintenance-config-fixes',
  law: {
    statement:
      'A config fix is changed once, for each of its files, a run since the merge shows a part that file feeds changed. Until then it is unchanged when a run began three days after the merge or later and its config is known, naming the parts not seen changed, and else it waits. Another part never counts. The settings include which skills the station enables, in any order. A fix with a file that could feed anything, or whose files are not known, is compared by the whole config. Nothing is known without a config from before the merge to compare with: its fingerprint is enough for the whole config, not for the parts.',
    authority:
      "config-fix.ts, on ConfigFixOutcome: 'a run since the merge used another config', 'no run before the merge has a config to compare with', 'no run used another config yet, and no run that began once the time was up shows the config', 'a run that began once the time was up still uses the config from before the merge'; on configFixFeedsOf: 'for each file, the parts it can change, of which the runs must show at least one changed'; and 'Each feed is compared on its own'. run-config.ts, on the settings: 'what the Terraform itself sets, including which skills the station enables'. That their order says nothing is the code's own.",
    limits:
      'A station with two skills. A station that swaps one skill for another is in config-fix.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/config-fix.ts#configFixOutcomeOf',
    'src/contexts/maintenance/domain/services/config-fix.ts#configFixFeedsOf',
    'src/contexts/maintenance/domain/services/config-fix.ts#feedKey',
    'src/contexts/maintenance/domain/services/config-fix.ts#partsOfFile',
    'src/contexts/maintenance/domain/services/config-fix.ts#skillOfFile',
    'src/contexts/maintenance/domain/services/config-fix.ts#sortedParts',
    'src/contexts/maintenance/domain/services/config-fix.ts#valueOf',
    'src/contexts/maintenance/domain/services/config-fix.ts#keysOf',
  ],
  histories: FIXES.flatMap((files) => [
    ...sequences(RUN_NAMES, 2).map((runs) => ({
      files,
      before: 'known' as Before,
      runs,
    })),
    ...(['lost', 'none'] as const).map((before) => ({
      files,
      before: before as Before,
      runs: ['another tidepool, soon', 'old, late'] as readonly Run[],
    })),
  ]),
  label: ({ files, before, runs }) =>
    `${files === null ? 'files not known' : files.join(' and ') || 'no files'}; ${before === 'known' ? '' : `${before} before; `}${runs.join('; ') || 'no run'}`,
  resolve: (history) => history,
  model: ({ files, before, runs }) => {
    const fed = files?.map(partsOf) ?? [];
    const whole = fed.length === 0 || fed.includes(null);

    if (before === 'none' || (before === 'lost' && !whole)) {
      return { kind: 'unknown' };
    }

    const movedBy = (run: Run): readonly Part[] | 'all' => {
      const config = configOf(run);

      return config === 'lost'
        ? 'all'
        : config === 'nothing kept'
          ? []
          : movedIn(config);
    };

    if (whole) {
      return runs.some(
        (run) => movedBy(run) === 'all' || movedBy(run).length > 0,
      )
        ? { kind: 'changed' }
        : runs.some((run) => isLate(run) && configOf(run) !== 'nothing kept')
          ? { kind: 'unchanged', parts: null }
          : { kind: 'waiting' };
    }

    // Only the parts are compared, so a run whose parts are lost shows nothing.
    const known = runs.filter(
      (run) => !['lost', 'nothing kept'].includes(configOf(run)),
    );
    const missing = fed.flatMap((parts) =>
      parts !== null &&
      !known.some((run) => parts.some((part) => movedBy(run).includes(part)))
        ? parts
        : [],
    );

    return missing.length === 0
      ? { kind: 'changed' }
      : known.some(isLate)
        ? {
            kind: 'unchanged',
            parts: EVERY_PART.filter((part) => missing.includes(part)).map(
              nameOf,
            ),
          }
        : { kind: 'waiting' };
  },
  driver: noting(({ files, before, runs }, observe) => {
    observe(
      'feeds',
      configFixFeedsOf(files ?? [], ['tidepool', 'grafana'])?.map((feed) =>
        feed
          .map((part) =>
            part.kind === 'skill' ? `skill:${part.key}` : part.kind,
          )
          .join(),
      ) ?? null,
    );
    observe(
      'outcome',
      configFixOutcomeOf(
        { mergedAt: MERGED, files },
        {
          before:
            before === 'none'
              ? null
              : {
                  agentFingerprint: 'agent old',
                  config: before === 'known' ? OLD : null,
                },
          since: runs.map((run) => {
            const config = configOf(run);

            return {
              // The whole config moved whenever a part did.
              agentFingerprint:
                config === 'nothing kept'
                  ? null
                  : `agent ${config !== 'lost' && movedIn(config).length === 0 ? 'old' : config}`,
              config:
                config === 'lost' || config === 'nothing kept'
                  ? null
                  : CONFIGS[config].config,
              beganAt: new Date(
                MERGED.getTime() +
                  (isLate(run) ? TAKES_EFFECT_MS : TAKES_EFFECT_MS - 1),
              ),
            };
          }),
        },
      ),
    );
  }),
  check: ({ files }, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'feeds',
      'each set of parts once',
      seen(observations, 'feeds'),
      feedsOf(files),
    ) ??
    differs(
      'outcome',
      'each file seen in a run',
      seen(observations, 'outcome'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the files feed nothing',
      law: 'each set of parts once',
      history: { enumerated: 1 },
      corrupt: saying('feeds', 'nothing'),
    },
    {
      name: 'nothing is told',
      law: 'each file seen in a run',
      history: { enumerated: 1 },
      corrupt: saying('outcome', 'nothing'),
    },
  ],
});
