// Whether a hook is asked about a change of which not every path is known, when its condition could hold for a path that is missing.
//
//   event.pullRequest == '' && 'db/1.sql' in event.changed, as the pull request opens    // → asked: the path may be missing
//   the same, on a later push                                                            // → not asked: no path makes it hold
import { taskViewOf } from '@integrations/application/ports/tasks-for-hooks.fake-spec';
import { hookMatching } from '@integrations/application/services/hook-matching';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import { pullRequestOpening } from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { CompiledHookRuntime } from '@integrations/infrastructure/hooks/hook.runtime';
import type { DrizzleHookDefinitionsReader } from '@integrations/infrastructure/persistence/drizzle/readers/hook-definitions.reader';
import { teams } from '@integrations/integrations.resources.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const NOW = new Date('2026-12-28T10:00:00.000Z');
const TEAM = TeamId.of('team_1');
const LATER = 'https://github.com/acme/web/pull/7';

interface Facts {
  readonly pullRequest: string | null;
  readonly changed: readonly string[];
  readonly isComplete: boolean;
}

// What a condition says: nothing where it fails.
type Truth = boolean | null;

// Each part as it is written, and what it says by hand.
const PARTS = {
  "event.pullRequest == ''": ({ pullRequest }) => pullRequest === null,
  // The library writes this one out without the brackets, and then it says no.
  'size(event.pullRequest) - (2 - 1) == 33': ({ pullRequest }) =>
    (pullRequest ?? '').length - 1 === 33,
  "event.title.matches('(')": () => null,
  "'db/1.sql' in event.changed": ({ changed }) => changed.includes('db/1.sql'),
  'event.changed.size() - (2 - 1) == 1': ({ changed }) => changed.length === 2,
  'event.changedComplete': ({ isComplete }) => isComplete,
} as const satisfies Record<string, (facts: Facts) => Truth>;

type Part = keyof typeof PARTS;

const isPart = (text: string): text is Part => text in PARTS;

const NAMED = Object.keys(PARTS).filter(isPart);

const JOINS = ['&&', '||'] as const;

type Join = (typeof JOINS)[number];

interface Condition {
  readonly text: string;
  readonly says: (facts: Facts) => Truth;
}

const written = (part: Part): Condition => ({ text: part, says: PARTS[part] });

const not = ({ text, says }: Condition): Condition => ({
  text: `!(${text})`,
  says: (facts) => {
    const said = says(facts);

    return said === null ? null : !said;
  },
});

// One side that decides is enough, whatever becomes of the other.
const joined = (one: Condition, join: Join, other: Condition): Condition => ({
  text: `(${one.text}) ${join} (${other.text})`,
  says: (facts) => {
    const said = [one.says(facts), other.says(facts)];
    const decides = join === '||';

    if (said.includes(decides)) {
      return decides;
    }

    return said.includes(null) ? null : !decides;
  },
});

const ONES = NAMED.map(written);
const PAIRS = ONES.flatMap((one) =>
  JOINS.flatMap((join) => ONES.map((other) => joined(one, join, other))),
);
const CONDITIONS: readonly Condition[] = [
  ...[...ONES, ...PAIRS].flatMap((each) => [each, not(each)]),
  ...PAIRS.flatMap((pair) =>
    [pair, not(pair)].flatMap((first) =>
      JOINS.flatMap((join) => ONES.map((last) => joined(first, join, last))),
    ),
  ),
];

const SAYS: ReadonlyMap<string, Condition['says']> = new Map(
  CONDITIONS.map(({ text, says }) => [text, says]),
);

interface History {
  readonly when: string;
  readonly pullRequest: string | null;
  readonly told: readonly string[];
}

const HISTORIES: readonly History[] = [...SAYS.keys()].flatMap((when) =>
  [null, LATER].flatMap((pullRequest) =>
    [[], ['src/a.ts']].map((told) => ({ when, pullRequest, told })),
  ),
);

const MISSING = [[], ['db/1.sql'], ['src/b.ts'], ['db/1.sql', 'src/b.ts']];

const readsPaths = (when: string): boolean =>
  /event\.changed(?!Complete)/.test(when);

// Whether it holds as it is told, or, where it reads the paths, for a fuller list, which may be all or not.
const mayHold = ({ when, pullRequest, told }: History): boolean => {
  const holds = (changed: readonly string[], isComplete: boolean): boolean =>
    SAYS.get(when)?.({ pullRequest, changed, isComplete }) === true;

  return (
    holds(told, false) ||
    (readsPaths(when) &&
      MISSING.some((missing) =>
        [true, false].some((isComplete) =>
          holds([...told, ...missing], isComplete),
        ),
      ))
  );
};

const expressions = new CelExpressionEngine();

const isAsked = async ({
  when,
  pullRequest,
  told,
}: History): Promise<boolean> => {
  const runtime = new CompiledHookRuntime(
    partial<DrizzleHookDefinitionsReader>({
      listening: async () => [
        {
          id: HookDefinitionId.of('hook_1'),
          key: HookKey.of('guard'),
          teamId: TEAM,
          // One that blocks is also asked in doubt.
          blocks: false,
          version: 1,
          document: {
            key: 'guard',
            on: 'pull-request.opening',
            when,
            steps: [{ name: 'ask', request: { url: 'https://a.example.com' } }],
            signing: { secretVersion: 1 },
            failure: 'continue',
          },
        },
      ],
    }),
    expressions,
    { generate: () => 'planned' },
    teams(),
  );
  const hook = firstOf(await runtime.listening(TEAM, 'pull-request.opening'));

  if (!hook || hook.broken !== null) {
    throw new Error(`the hook cannot be read: ${hook?.broken}`);
  }

  return (
    hookMatching(runtime, hook, {
      on: 'pull-request.opening',
      occurrence: HookOccurrenceKey.of('opening_7'),
      firing: null,
      run: null,
      at: NOW,
      event: pullRequestOpening(told, 'acme/web', false, pullRequest),
      task: taskViewOf({}),
    }) !== 'does-not-hold'
  );
};

const LAW =
  'a hook whose condition could hold for a path that is missing is asked';

oracleProperty({
  id: 'hook-conditions-on-missing-paths',
  law: {
    statement:
      'A hook whose condition holds is asked, and so is one whose condition reads the changed paths and would hold once paths that are missing were named. One that reads the paths is left out only where no fuller list makes it hold. A condition that reads no path, but only whether they are all, goes by what is so.',
    authority:
      "hook-resource.response.dto.ts, on 'when': where some paths may be missing, a condition that reads event.changed counts as met, unless a part that reads neither event.changed nor event.changedComplete makes the whole condition false whatever paths changed.",
    limits:
      'Conditions of up to three parts, joined with && and || and turned round with !. The other way is not claimed: a hook may be asked although no path makes its condition hold. hook.runtime.spec.ts has the conditions that leave a hook out.',
  },
  owns: [
    'src/contexts/integrations/infrastructure/hooks/hook.runtime.ts#CompiledHookRuntime.isFalseForAnyPaths',
    'src/platform/expressions/cel-expression.engine.ts#CelExpressionEngine.partsOf',
  ],
  histories: [...HISTORIES],
  label: ({ when, pullRequest, told }) =>
    `${when}; ${pullRequest === null ? 'opening' : 'a later push'}, told of ${told.length}`,
  resolve: (history: History) => history,
  model: mayHold,
  driver: noting(async (history, observe) => {
    observe('asked', await isAsked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    (expected
      ? differs('asked', LAW, seen(observations, 'asked'), true)
      : null) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a hook that could hold is left out',
      law: LAW,
      history: { enumerated: 0 },
      corrupt: saying('asked', false),
    },
  ],
});
