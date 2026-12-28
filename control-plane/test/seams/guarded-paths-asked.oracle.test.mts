// Whether the hook of a team that guards a folder is asked about every change to it, when GitHub names only so many of the files that changed.
//
//   a branch changes db/1.sql                     // → the hook is asked, and stops the pull request
//   a branch moves db/1.sql to src/               // → the same
//   a branch changes more files than GitHub names // → the hook is asked, and told that some may be missing
import { GitHubPullRequests } from '@github/infrastructure/github/github-pull-requests';
import { causationInMemory } from '@integrations/application/ports/causation.fake-spec';
import type { HookFiringHistoryPort } from '@integrations/application/ports/hook-firing-history.port';
import type { StepRequest } from '@integrations/application/ports/hook-runtime.port';
import type { HookTaskNotesPort } from '@integrations/application/ports/hook-task-notes.port';
import type { TasksForHooksPort } from '@integrations/application/ports/tasks-for-hooks.port';
import {
  firingsInMemory,
  stepsOf,
} from '@integrations/application/services/hook-firings.fake-spec';
import type { HooksListening } from '@integrations/application/services/hooks-listening.service';
import type { LifecycleHookTriggers } from '@integrations/application/services/lifecycle-hook-triggers.service';
import { RunBeforeHooks } from '@integrations/application/services/run-before-hooks.service';
import { WorkHookFirings } from '@integrations/application/services/work-hook-firings.service';
import { HookFiring } from '@integrations/domain/aggregates/hook-firing.aggregate';
import { CausalChain } from '@integrations/domain/value-objects/causal-chain.vo';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookOccurrence } from '@integrations/domain/value-objects/hook-occurrence.vo';
import { LifecycleHooks } from '@integrations/infrastructure/acl/lifecycle-hooks.adapter';
import { TaskViewMapper } from '@integrations/infrastructure/acl/task-view.mapper';
import { CompiledHookRuntime } from '@integrations/infrastructure/hooks/hook.runtime';
import type { DrizzleHookDefinitionsReader } from '@integrations/infrastructure/persistence/drizzle/readers/hook-definitions.reader';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { TaskViewDto } from '@work/application/ports/task-views.port';
import { openingsInMemory } from '@work/application/services/later-push-hook.fake-spec';
import { PullRequestOpeningHook } from '@work/application/services/pull-request-opening-hook';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { PullRequestHookDeniedError } from '@work/domain/exceptions/pull-request-hook-denied.error';
import { Branch } from '@work/domain/value-objects/branch.vo';

import { noting, saying, seen } from './histories';

const NOW = new Date('2026-12-28T10:00:00.000Z');

type Route = 'opening' | 'merged';

// What GitHub's documentation says it names at most: of a comparison, all on its first page, and of a pull request.
const MOST = { opening: 300, merged: 3_000 } as const;

// The most paths a hook is told of: no expression reads a longer list (cel-variables.spec.ts).
const MOST_TOLD = 512;

const FILES = {
  opening: [1, 2, 299, 300, 301, 650],
  merged: [1, 512, 513, 2_999, 3_000, 3_001],
} as const;

// Each has two paths.
const MOVED = { opening: [256, 257, 299, 301], merged: [257, 3_000] } as const;

const WAYS = ['edited', 'removed', 'moved away', 'moved in'] as const;

type Way = (typeof WAYS)[number];

// How the team wrote what its hook is about: the document of the hook, and whether that is any path of the folder.
const RULES = {
  'the folder as a path': { match: { paths: ['db/'] } },
  'the folder as a glob': { match: { paths: ['docs/**', 'db/**'] } },
  'a condition that finds a path': {
    when: "event.changed.exists(path, path.startsWith('db/'))",
  },
  'a condition that finds no other path': {
    when: "!event['changed'].all(path, !path.startsWith('db/'))",
  },
  'the folder in another repository': {
    match: { paths: ['db/'], repositories: ['acme/web'] },
  },
  'a condition about another repository': {
    when: "event.repository == 'acme/web'",
  },
  'a condition about a path and another repository': {
    when: "event.repository == 'acme/web' && event.changed.exists(path, path.startsWith('db/'))",
  },
} as const satisfies Record<string, object>;

type Rule = keyof typeof RULES;

const isRule = (name: string): name is Rule => name in RULES;

const isAboutTheFolder = (rule: Rule): boolean =>
  !rule.includes('another repository');

interface History {
  readonly route: Route;
  readonly files: number;
  // What becomes of all the other files.
  readonly others: 'edited' | 'moved';
  // Where the guarded file is among all that changed, as GitHub orders them.
  readonly guarded: { readonly at: number; readonly way: Way } | null;
  readonly rule: Rule;
  readonly failure: 'block' | 'continue';
}

const placesIn = (route: Route, files: number): readonly number[] => [
  ...new Set(
    [0, 255, 256, MOST[route] - 1, MOST[route], files - 1].filter(
      (at) => at < files,
    ),
  ),
];

const HISTORIES: readonly History[] = (['opening', 'merged'] as const).flatMap(
  (route) =>
    [
      ...FILES[route].map((files) => ({ files, others: 'edited' as const })),
      ...MOVED[route].map((files) => ({ files, others: 'moved' as const })),
    ].flatMap(({ files, others }) =>
      [
        null,
        ...placesIn(route, files).flatMap((at) =>
          WAYS.map((way) => ({ at, way })),
        ),
      ].flatMap((guarded) =>
        Object.keys(RULES)
          .filter(isRule)
          .flatMap((rule) =>
            // Nothing is left to block once it is merged.
            (route === 'opening'
              ? (['block', 'continue'] as const)
              : (['continue'] as const)
            ).map((failure): History => ({
              route,
              files,
              others,
              guarded,
              rule,
              failure,
            })),
          ),
      ),
    ),
);

interface Expected {
  readonly outcome: 'goes on' | 'asked';
  readonly told: {
    readonly guarded: readonly string[];
    readonly complete: boolean;
  } | null;
}

// How many paths the files up to this one have.
const pathsBefore = ({ others }: History, at: number): number =>
  others === 'edited' ? at : at * 2;

const expectedOf = (history: History): Expected => {
  const { route, files, guarded, rule } = history;
  const named = Math.min(files, MOST[route]);
  const isNamed = guarded !== null && guarded.at < named;
  const isMoved = guarded?.way === 'moved away' || guarded?.way === 'moved in';
  // Its new path comes before its old one.
  const place =
    guarded === null
      ? 0
      : pathsBefore(history, guarded.at) +
        (guarded.way === 'moved away' ? 1 : 0);
  const isTold = isNamed && place < MOST_TOLD;
  const guardedPaths = isMoved ? 2 : 1;
  const paths = isNamed
    ? pathsBefore(history, named - 1) + guardedPaths
    : pathsBefore(history, named);
  const mayLackSome = files >= MOST[route];
  const isToldAll = !mayLackSome && paths <= MOST_TOLD;
  const isAsked =
    isAboutTheFolder(rule) &&
    (rule.startsWith('the folder')
      ? isNamed || mayLackSome
      : isTold || !isToldAll);

  return isAsked
    ? {
        outcome: 'asked',
        told: { guarded: isTold ? ['db/1.sql'] : [], complete: isToldAll },
      }
    : { outcome: 'goes on', told: null };
};

const GUARDED = {
  edited: { filename: 'db/1.sql', status: 'modified' },
  removed: { filename: 'db/1.sql', status: 'removed' },
  'moved away': {
    filename: 'src/1.sql',
    status: 'renamed',
    previous_filename: 'db/1.sql',
  },
  'moved in': {
    filename: 'db/1.sql',
    status: 'renamed',
    previous_filename: 'src/1.sql',
  },
} as const satisfies Record<Way, object>;

const changedBy = ({ files, others, guarded }: History): readonly object[] =>
  Array.from({ length: files }, (_, at) =>
    guarded?.at === at
      ? GUARDED[guarded.way]
      : others === 'edited'
        ? { filename: `src/${at}.ts`, status: 'modified' }
        : {
            filename: `src/${at}.ts`,
            status: 'renamed',
            previous_filename: `lib/${at}.ts`,
          },
  );

// As GitHub answers by its documentation.
const answeredBy = (history: History, raw: string): unknown => {
  const { pathname, searchParams } = new URL(raw);
  const page = Number(searchParams.get('page') ?? 1);
  const perPage = Number(searchParams.get('per_page') ?? 30);
  const all = changedBy(history);

  if (pathname === '/repos/acme/api') {
    return { default_branch: 'main' };
  }

  if (pathname === '/repos/acme/api/compare/main...fix/queue') {
    return {
      commits: [],
      ...(page === 1 ? { files: all.slice(0, MOST.opening) } : {}),
    };
  }

  if (pathname === '/repos/acme/api/pulls/7/files') {
    return all
      .slice(0, MOST.merged)
      .slice((page - 1) * perPage, page * perPage);
  }

  throw new Error(`nobody asks GitHub for ${pathname}`);
};

const VIEW: TaskViewDto = {
  taskId: 'task_1',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  title: 'Fix the queue',
  url: 'https://spotlight.example.com/t/1',
  line: 'delivery',
  station: 'Build',
  stationKey: 'build',
  marks: {},
  repositories: ['acme/api'],
  pullRequests: [],
  runId: null,
};

const REPOSITORY = Repository.of('acme/api');
const HOOK = HookDefinitionId.of('hook_1');

const expressions = new CelExpressionEngine();
const clock = { now: () => NOW, sleep: async () => {} };
const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const isTold = (
  body: unknown,
): body is {
  readonly event: {
    readonly changed: readonly string[];
    readonly changedComplete: boolean;
  };
} => typeof body === 'object' && body !== null && 'event' in body;

class World {
  told: Expected['told'] = null;

  readonly #pullRequests = new GitHubPullRequests({
    credential: async () => ({ username: 'x-access-token', password: 'token' }),
  });

  readonly #runtime: CompiledHookRuntime;

  constructor(private readonly history: History) {
    const { route, rule, failure } = history;
    const definition = {
      id: HOOK,
      key: HookKey.of('guard'),
      teamId: TeamId.of('team_1'),
      blocks: failure === 'block',
      version: 1,
      document: {
        key: 'guard',
        on: `pull-request.${route}`,
        ...RULES[rule],
        steps: [{ name: 'ask', request: { url: 'https://dba.example.com/' } }],
        signing: { secretVersion: 1 },
        failure,
      },
    };

    this.#runtime = new CompiledHookRuntime(
      partial<DrizzleHookDefinitionsReader>({
        listening: async () => [definition],
        withId: async () => definition,
      }),
      expressions,
      { generate: () => 'planned' },
      {
        find: async (id) => ({
          id,
          workspaceId: WorkspaceId.of('workspace_1'),
          key: 'core',
          name: 'Core',
          members: [],
        }),
        inWorkspace: async () => [],
      },
    );
  }

  async outcome(): Promise<Expected['outcome']> {
    const { fetch } = globalThis;

    globalThis.fetch = async (url) =>
      Response.json(
        answeredBy(this.history, url instanceof Request ? url.url : `${url}`),
      );

    try {
      return this.history.route === 'opening'
        ? await this.#opened()
        : await this.#merged();
    } finally {
      globalThis.fetch = fetch;
    }
  }

  // The one behind the hook, who says no to all that it is asked.
  #steps() {
    return stepsOf(({ hook, step, instance, earlier }: StepRequest) => {
      const written = this.#runtime.written(hook, step, instance, earlier);
      const body: unknown =
        written.kind === 'request' ? JSON.parse(written.body) : null;

      if (!isTold(body)) {
        throw new Error('the hook is not told what changed');
      }

      this.told = {
        guarded: body.event.changed.filter((each) => each.startsWith('db/')),
        complete: body.event.changedComplete,
      };

      return {
        outcome: { name: step, status: 'done', output: null },
        denyReason: 'a DBA must look',
        trace: null,
      };
    }).steps;
  }

  async #opened(): Promise<Expected['outcome']> {
    const before = new RunBeforeHooks(
      this.#runtime,
      this.#steps(),
      { generate: () => 'occurrence_1' },
      clock,
      logger,
      { currentOf: async () => null },
    );

    try {
      await new PullRequestOpeningHook(
        {
          teamOf: async () => VIEW.teamId,
          of: async () => VIEW,
          ofNew: async () => VIEW,
          ofPullRequest: async () => VIEW,
        },
        new LifecycleHooks(
          partial<HooksListening>({ on: async () => true }),
          before,
          partial<LifecycleHookTriggers>({}),
        ),
        this.#pullRequests,
        openingsInMemory(),
        { generate: () => 'opening_1' },
        clock,
        logger,
      ).allows({
        task: partial<Task>({
          id: TaskId.of('task_1'),
          workspaceId: WorkspaceId.of('ws_1'),
          branch: Branch.of('fix/queue'),
          base: null,
        }),
        runId: null,
        repository: REPOSITORY,
        title: 'Fix the queue',
      });

      return 'goes on';
    } catch (error) {
      if (error instanceof PullRequestHookDeniedError) {
        return 'asked';
      }

      throw error;
    }
  }

  async #merged(): Promise<Expected['outcome']> {
    const occurrence = HookOccurrence.pullRequestMerged(
      PullRequestUrl.of('https://github.com/acme/api/pull/7'),
      REPOSITORY,
      'a'.repeat(40),
    );
    const link = {
      kind: 'hook' as const,
      key: 'hook:hook_1',
      description: 'the hook guard',
    };
    const { firings, last } = firingsInMemory(
      HookFiring.rehydrate({
        id: HookFiringId.of('firing_1'),
        hookId: HOOK,
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        taskId: TaskId.of('task_1'),
        run: null,
        stationKey: StationKey.of('build'),
        on: occurrence.on,
        occurrence: occurrence.key,
        firedAt: NOW,
        event: occurrence.facts,
        matched: false,
        cause: CausalChain.none(),
        link,
        steps: [],
        progress: { kind: 'pending', dueAt: NOW, failure: null },
        attempts: 0,
        version: 1,
      }),
    );

    await new WorkHookFirings(
      this.#runtime,
      this.#steps(),
      firings,
      partial<HookFiringHistoryPort>({ recentRepeats: async () => 0 }),
      partial<TasksForHooksPort>({
        of: async () => TaskViewMapper.toView(VIEW),
      }),
      partial<HookTaskNotesPort>({}),
      this.#pullRequests,
      clock,
      causationInMemory(),
      logger,
      telemetryInMemory(),
      entriesApart(() => NOW).apart,
    ).workOne();

    const kind = last()?.progress.kind;

    if (kind !== 'done' && kind !== 'skipped') {
      throw new Error(`the firing is ${kind}`);
    }

    return kind === 'done' ? 'asked' : 'goes on';
  }
}

oracleProperty({
  id: 'guarded-paths-asked',
  law: {
    statement:
      'Before a pull request opens, a hook that guards a folder is asked whenever the branch changes a file of that folder: edits it, removes it, or moves it in or out. When GitHub names as many files as it does at most, some may be missing, so the hook is asked whatever is named, and is told that the paths may not be all. The same goes for a condition over event.changed when there are more paths than an expression can read. This holds whether the hook blocks or continues, and in the same way for a merged pull request. A hook about another repository is not asked, nor is one whose folder no file touches where GitHub names all.',
    authority:
      "docs.github.com, REST API, 'Compare two commits': the changed files are shown only on the first page of results, up to 300 for the whole comparison; 'List pull requests files': responses include a maximum of 3000 files. hook-match.vo.spec.ts: 'matches paths when some may have changed that nobody named, and goes by the rest as ever'. hook-resource.response.dto.ts, on paths and when.",
    limits:
      'One hook with one step, one guarded file, and a service behind the hook that denies whatever it is asked. At exactly 300 and 3000 files GitHub may have named all of them, and does not say so: that counts as some missing. Of a condition that reads the changed paths and something else, only one with a part beside && that does not hold is here: with some paths missing, others may be asked although they do not hold (condition-parts.ts). What a service makes of being told that paths are missing is its own affair, as is a body that a team writes without event.changedComplete. Commits that are pushed once the pull request is open are the matter of pushes-onto-open-pull-requests.',
  },
  owns: [
    'src/contexts/github/infrastructure/github/github-pull-requests.ts#GitHubPullRequests.changedOn',
    'src/contexts/github/infrastructure/github/github-pull-requests.ts#GitHubPullRequests.changedIn',
    'src/contexts/integrations/domain/value-objects/hook-match.vo.ts#HookMatch.matches',
    'src/contexts/integrations/domain/value-objects/hook.vo.ts#Hook.mayHoldForMore',
    'src/contexts/integrations/infrastructure/hooks/hook.runtime.ts#CompiledHookRuntime.isFalseForAnyPaths',
    'src/contexts/work/application/services/pull-request-opening-hook.ts#PullRequestOpeningHook.allows',
  ],
  histories: [...HISTORIES],
  label: ({ route, files, others, guarded, rule, failure }) =>
    `${route}, ${files} files, the others ${others}, ${guarded ? `number ${guarded.at + 1} guarded and ${guarded.way}` : 'none guarded'}; ${rule} (${failure})`,
  resolve: (history: History) => history,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const world = new World(history);

    observe('outcome', await world.outcome());
    observe('told', world.told);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'no change to a guarded path passes unasked, and nobody is asked for nothing',
      seen(observations, 'outcome'),
      expected.outcome,
    ) ??
    differs(
      'told',
      'who is asked is told what changed, and whether that is all',
      seen(observations, 'told'),
      expected.told,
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
      name: 'nobody is asked, or somebody for nothing',
      law: 'no change to a guarded path passes unasked, and nobody is asked for nothing',
      history: { enumerated: 0 },
      corrupt: saying('outcome', 'asked'),
    },
    {
      name: 'the paths are said to be all where they are not',
      law: 'who is asked is told what changed, and whether that is all',
      history: { enumerated: 0 },
      corrupt: saying('told', { guarded: [], complete: true }),
    },
  ],
});
