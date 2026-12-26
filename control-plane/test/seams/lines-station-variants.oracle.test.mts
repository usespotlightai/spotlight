// Which config a station runs while a variant of it is tried, and the line changes underneath.
//
//   try A, then change the live prompt                 // → A goes on, on the line as it is now
//   try A, turn canaries off, then on again             // → A, none, and A again until it ends
//   try A, drop Build, then bring it back               // → a new station, which has no variant
import type { LineView } from '@lines/application/contracts/line-view.contract';
import { LineViewMapper } from '@lines/application/mappers/line-view.mapper';
import { canaryTermsFor } from '@lines/application/ports/canary-terms.fake-spec';
import type { PublishedLineViewsPort } from '@lines/application/ports/published-line-views.port';
import { ApplyLines } from '@lines/application/services/apply-lines.service';
import { CatalogDenials } from '@lines/application/services/catalog-denials.service';
import { PublishedLines } from '@lines/application/services/published-lines.service';
import { StationVariants } from '@lines/application/services/station-variants.service';
import type { Line } from '@lines/domain/aggregates/line.aggregate';
import type { StationVariant } from '@lines/domain/aggregates/station-variant.aggregate';
import type { StationVariantRepository } from '@lines/domain/repositories/station-variant.repository';
import { LineDefinitionRendering } from '@lines/infrastructure/lines/line-definition-rendering';
import { LineCompiler } from '@lines/infrastructure/lines/line.compile';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { LinesInMemory } from './lines-in-memory';

const DAY = 24 * 60 * 60_000;

const START = new Date('2026-12-01T09:00:00.000Z').getTime();

const WORKSPACE = WorkspaceId.of('ws_1');

const buildWith = (prompt: string, tools: readonly string[]) => ({
  key: 'build',
  name: 'Build',
  prompt,
  tools,
  passesTo: ['check'],
});

interface Live {
  readonly build: string | null;
  readonly check: string;
  readonly canary: boolean;
  // Whether the line files its maintenance tasks at Build, which then has to be able to open pull requests.
  readonly maintains: boolean;
}

const LIVES = {
  'the first config': {
    build: 'Live one.',
    check: 'Check one.',
    canary: true,
    maintains: false,
  },
  'new prompts': {
    build: 'Live two.',
    check: 'Check two.',
    canary: true,
    maintains: false,
  },
  'canaries off': {
    build: 'Live one.',
    check: 'Check one.',
    canary: false,
    maintains: false,
  },
  'maintenance at Build': {
    build: 'Live one.',
    check: 'Check one.',
    canary: true,
    maintains: true,
  },
  'no Build': {
    build: null,
    check: 'Check one.',
    canary: true,
    maintains: false,
  },
} as const satisfies Record<string, Live>;

type LiveName = keyof typeof LIVES;

const isLive = (step: string): step is LiveName => step in LIVES;

const VARIANTS = {
  'try A': { prompt: 'As A.', opensPullRequests: true, days: 10 },
  'try B': { prompt: 'As B.', opensPullRequests: true, days: 14 },
  'try C, without pull requests': {
    prompt: 'As C.',
    opensPullRequests: false,
    days: 10,
  },
  'try D, for longer than the window': {
    prompt: 'As D.',
    opensPullRequests: true,
    days: 15,
  },
} as const;

type Trying = keyof typeof VARIANTS;

const isTrying = (step: string): step is Trying => step in VARIANTS;

const STEPS = [
  'the first config',
  'new prompts',
  'canaries off',
  'maintenance at Build',
  'no Build',
  'try A',
  'try B',
  'try C, without pull requests',
  'try D, for longer than the window',
  'end A',
  'ten days pass',
] as const;

type Step = (typeof STEPS)[number];

interface Now {
  readonly answer: string;
  // The variant that the station runs.
  readonly variant: string | null;
  // The prompts of a run that gets the variant, at Build and at the station after it; or why it cannot get it.
  readonly run: readonly string[] | null;
}

const LAST_IN_WINDOW = 14;

// The rule: one variant of a station at a time, for the days it was given, and only while its line tries configs.
const model = (steps: readonly Step[]): readonly Now[] => {
  let live: Live = LIVES['the first config'];
  let day = 0;
  let trying: { readonly step: Trying; readonly until: number } | null = null;

  const running = () =>
    trying && day < trying.until ? VARIANTS[trying.step] : null;
  const fits = (variant: (typeof VARIANTS)[Trying]) =>
    variant.opensPullRequests || !live.maintains;
  const answerTo = (step: Trying): string => {
    const variant = VARIANTS[step];

    if (live.build === null) {
      return 'no-station';
    }
    if (!live.canary) {
      return 'canary-off';
    }
    if (variant.days > LAST_IN_WINDOW) {
      return 'longer-than-window';
    }
    if (trying && running()) {
      return trying.step === step ? 'opened' : 'station-has-variant';
    }
    if (!fits(variant)) {
      return 'invalid-block at maintenance.station';
    }

    trying = { step, until: day + variant.days };

    return 'opened';
  };

  return steps.map((step) => {
    let answer = 'done';

    if (isLive(step)) {
      live = LIVES[step];
      // A station that comes back is a new one.
      trying = live.build === null ? null : trying;
    } else if (isTrying(step)) {
      answer = answerTo(step);
    } else if (step === 'ten days pass') {
      day += 10;
    } else if (trying?.step === 'try A') {
      trying = null;
    }

    const variant = live.canary ? running() : null;

    return {
      answer,
      variant: variant && trying ? trying.step : null,
      run:
        variant &&
        (fits(variant)
          ? [variant.prompt, live.check]
          : ['refused at maintenance.station']),
    };
  });
};

const compiler = new LineCompiler(canaryTermsFor());

const planOf = (name: LiveName) => {
  const live: Live = LIVES[name];
  const compiled = compiler.compile({
    key: 'delivery',
    name: 'Delivery',
    maintenance: {
      enabled: live.maintains,
      ...(live.build === null ? {} : { station: 'build' }),
      canary: { enabled: live.canary, window: `${LAST_IN_WINDOW}d` },
    },
    stations: [
      {
        key: 'backlog',
        name: 'Backlog',
        kind: 'backlog',
        passesTo: [live.build === null ? 'check' : 'build'],
      },
      ...(live.build === null ? [] : [buildWith(live.build, ['pull-request'])]),
      { key: 'check', name: 'Check', prompt: live.check, ends: true },
      { key: 'completed', name: 'Completed', kind: 'completed' },
    ],
  });

  if (!compiled.ok) {
    throw new Error(`${name}: ${JSON.stringify(compiled.problems)}`);
  }

  return compiled.line;
};

const PLANS = new Map(
  STEPS.filter(isLive).map((name) => [name, planOf(name)] as const),
);

const catalog = new CatalogDenials({
  resolve: async () => ({ tools: [], skills: [], denied: [] }),
  call: async () => {
    throw new Error('Nothing here calls a catalog item');
  },
});

const HASH = { sha256: (text: string) => text };

const viewOf = (line: Line | null | undefined): LineView | null =>
  line ? LineViewMapper.of(line, HASH) : null;

// One row for each station, which only makes room for another once it ended, as the table has it.
class VariantsInMemory implements StationVariantRepository {
  readonly #rows = new Map<string, StationVariant>();

  async atStation({ value }: { readonly value: string }) {
    return this.#rows.get(value) ?? null;
  }

  async add(variant: StationVariant): Promise<boolean> {
    if (this.#rows.get(variant.stationId.value)?.runsAt(variant.openedAt)) {
      return false;
    }

    this.#rows.set(variant.stationId.value, variant);

    return true;
  }

  async remove(variant: StationVariant): Promise<void> {
    if (this.#rows.get(variant.stationId.value)?.id === variant.id) {
      this.#rows.delete(variant.stationId.value);
    }
  }
}

const driver = async (
  steps: readonly Step[],
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const lines = new LinesInMemory();
  const rendering = new LineDefinitionRendering();
  let made = 0;
  const ids = { generate: () => `id_${(made += 1)}` };
  let now = START;
  const applying = new ApplyLines(lines, lines, { lock: async () => {} }, ids);
  const plan = (name: LiveName) => {
    const found = PLANS.get(name);

    if (!found) {
      throw new Error(`No plan for ${name}`);
    }

    return found;
  };
  const { id: lineId } = await applying.create(
    {
      id: TeamId.of('team_1'),
      workspaceId: WORKSPACE,
      key: 'core',
      name: 'Core',
      members: [],
    },
    plan('the first config'),
    changeActorIn(),
  );
  const published = new PublishedLines(
    lines,
    partial<PublishedLineViewsPort>({
      withId: async (id) => viewOf(await lines.find(id)),
      atStation: async (id) =>
        viewOf(lines.all.find((each) => each.stationAt(id))),
    }),
    {
      withId: async (id) => {
        const line = await lines.find(id);

        return (
          line && {
            id: line.id.value,
            version: line.version,
            teamId: line.teamId,
            key: line.key.value,
            definition: rendering.definitionOf(line),
          }
        );
      },
      at: async () => null,
      ofTeam: async () => [],
      ofTeams: async () => [],
    },
    compiler,
    rendering,
    catalog,
    ids,
    HASH,
  );
  const variants = new StationVariants(
    new VariantsInMemory(),
    published,
    { now: () => new Date(now), sleep: async () => {} },
    canaryTermsFor(),
  );
  const stationNow = async () =>
    (await lines.find(lineId))?.stations.find(
      ({ key }) => key.value === 'build',
    )?.id ?? null;
  let lastBuild = await stationNow();

  if (!lastBuild) {
    throw new Error('The first config has a station Build');
  }

  const seenNow: Now[] = [];

  for (const step of steps) {
    let answer = 'done';

    if (isLive(step)) {
      const line = await lines.find(lineId);

      if (line) {
        await applying.reconcile(line, plan(step), changeActorIn());
      }
      lastBuild = (await stationNow()) ?? lastBuild;
    } else if (isTrying(step)) {
      const { prompt, opensPullRequests, days } = VARIANTS[step];
      const opened = await variants.open({
        id: step,
        workspaceId: WORKSPACE,
        lineId,
        stationId: lastBuild,
        block: buildWith(prompt, opensPullRequests ? ['pull-request'] : []),
        share: 0.3,
        endsAt: new Date(now + days * DAY),
      });

      answer =
        opened.outcome === 'opened'
          ? 'opened'
          : [
              opened.reason,
              ...opened.problems.map(
                ({ field }) => `at ${field.segments.join('.')}`,
              ),
            ].join(' ');
    } else if (step === 'ten days pass') {
      now += 10 * DAY;
    } else {
      await variants.close(lastBuild, 'try A');
    }

    const variant = await variants.at(lastBuild);
    const run =
      variant &&
      (await published.preview({
        lineId,
        stationKey: StationKey.of('build'),
        block: variant.block,
      }));

    seenNow.push({
      answer,
      variant: variant?.id ?? null,
      run:
        run &&
        (run.ok
          ? run.line.stations.flatMap(({ agentPrompt }) => agentPrompt ?? [])
          : run.problems.map(
              ({ field }) => `refused at ${field.segments.join('.')}`,
            )),
    });
  }

  observe('after each step', seenNow);
};

oracleProperty({
  id: 'lines-station-variants',
  law: {
    statement:
      'A station runs at most one variant at a time: the one that was opened last on a free station, until its days are over or it is ended. It runs only while the line has the station and tries configs, and it goes on if the line starts to again before its days are over. A run that gets the variant has the block of the variant, on the line as it is now. A variant is refused with the reason, and changes nothing, on a station that is gone, on a line that tries no configs, for longer than the window, on a station that has another one, and where the line could not have its block. A block that no longer fits a line that changed since is refused with the place, never with an error.',
    authority:
      "station-variants.port.ts, at `at`: 'The variant a station runs now: none once it ended, or while its line's canary is off'. station-variants.service.spec.ts: 'runs one variant per station at a time, and opens the same one twice as once', 'takes the place of a variant that ended, its own included', 'refuses a variant that runs longer than the line’s canary window', 'refuses a block the line cannot compile, with its problems' and 'closes only the variant it is asked to close'. reconcile-line.spec.ts: 'gives a station nobody had before an identity of its own'. variant-lines.service.ts: 'its variant no longer fits the line'.",
    limits:
      "One station of one line, up to four steps, one after another: that two opened at once leave one is for the table, whose key is the station. The variants and lines are in memory. The only block that does not fit is one that can't open pull requests where the line files its maintenance. Which tasks get the variant, and that Work runs the live config where it no longer fits, is in variant-lines.service.spec.ts. Replays ends the canary of a variant once its line tries no configs, which is not here. The row of a variant whose station is gone stays, and nothing reads it.",
  },
  owns: [
    'src/contexts/lines/application/services/station-variants.service.ts#StationVariants.at',
    'src/contexts/lines/application/services/station-variants.service.ts#StationVariants.open',
    'src/contexts/lines/application/services/station-variants.service.ts#StationVariants.close',
    'src/contexts/lines/domain/aggregates/station-variant.aggregate.ts#StationVariant.runsAt',
    'src/contexts/lines/domain/aggregates/station-variant.aggregate.ts#StationVariant.runsOn',
    'src/contexts/lines/application/services/published-lines.service.ts#PublishedLines.preview',
    'src/contexts/lines/domain/services/maintenance-station.ts#undeliverableMaintenance',
  ],
  histories: sequences(STEPS, 4),
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model,
  driver: noting(driver),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each step',
      'the station runs the one variant that is open, on the line as it is',
      seen(observations, 'after each step'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a variant runs that nobody opened',
      law: 'the station runs the one variant that is open, on the line as it is',
      history: { enumerated: 1 },
      corrupt: saying('after each step', [
        { answer: 'done', variant: 'try A', run: ['As A.', 'Check one.'] },
      ]),
    },
    {
      name: 'a block that does not fit is an error',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'InvalidMaintenancePolicyError'),
    },
  ],
});
