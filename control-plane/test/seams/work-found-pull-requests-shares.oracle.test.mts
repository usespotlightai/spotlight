// Many tasks can wait on GitHub's word at once, and each question counts for the limit that GitHub sets a workspace.
//
//   70 of ws_1, 1 of ws_2                     // → 50 of ws_1 and the one of ws_2
//   70 of each of three, no access for ws_1   // → 1 of ws_1, and its places go to the others
import { UpstreamRefusalError } from '@shared-kernel/application/errors/upstream-refusal.error';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { Task } from '@work/domain/aggregates/task.aggregate';

import { noting, saying, seen } from './histories';
import { asksGitHub, lostTask } from './lost-pull-requests';

const PLACES = {
  'pull requests': { max: 100, ofEach: 50 },
  branches: { max: 50, ofEach: 25 },
} as const;

type For = keyof typeof PLACES;

const WORKSPACES = ['ws_1', 'ws_2', 'ws_3'] as const;

type Workspace = (typeof WORKSPACES)[number];

interface History {
  readonly for: For;
  // How many tasks of each workspace wait.
  readonly waiting: Readonly<Record<Workspace, number>>;
  // The question of the first workspace that GitHub answers with no access.
  readonly noAccessAt: number | null;
}

const histories: readonly History[] = (
  ['pull requests', 'branches'] as const
).flatMap((asksFor) => {
  const { ofEach } = PLACES[asksFor];
  const counts = [0, 1, ofEach - 1, ofEach, ofEach + 1, 2 * ofEach + 5];

  return counts.flatMap((one) =>
    counts.flatMap((two) =>
      [0, 1, ofEach + 1].flatMap((three) =>
        [null, 1, ofEach - 5].map((noAccessAt) => ({
          for: asksFor,
          waiting: { ws_1: one, ws_2: two, ws_3: three },
          noAccessAt,
        })),
      ),
    ),
  );
});

const numbered = (workspace: Workspace, nth: number): number =>
  (WORKSPACES.indexOf(workspace) + 1) * 1000 + nth;

const made = new Map<string, Task>();

const taskOf = (asksFor: For, workspace: Workspace, nth: number): Task => {
  const key = `${asksFor} ${workspace} ${nth}`;
  const task =
    made.get(key) ??
    lostTask({
      id: `task_${numbered(workspace, nth)}`,
      workspace,
      ...(asksFor === 'branches' ? { pushedAt: -60 } : { openedAt: -60 }),
    });

  made.set(key, task);

  return task;
};

oracleProperty({
  id: 'work-found-pull-requests-shares',
  law: {
    statement:
      'At each tick Spotlight asks GitHub for 100 tasks that wait on a pull request at most, and for 50 with only a branch, and no more than half of them are of one workspace. The workspaces take turns. Places that a workspace can’t use, as it has no more tasks or GitHub gives no access to it, go to the others.',
    authority:
      "reconcile-task-pull-requests.service.ts: 'Half of the places at most go to one workspace, however many of its tasks wait' and 'one that spent it is left for the next tick and its places go to the others'. task-pull-request-reconciliation.e2e-spec.ts: 'shares its places among the workspaces, one of each before a second of any, and leaves out those it is told'.",
    limits:
      'Three workspaces and one tick. The database gives one of each workspace before a second of any here in the order they were made, and in Spotlight at random. Only the first workspace has no access.',
  },
  owns: [
    'src/contexts/work/application/services/reconcile-task-pull-requests.service.ts#ReconcileTaskPullRequests.reconcile',
  ],
  histories,
  label: ({ for: asksFor, waiting, noAccessAt }) =>
    `${asksFor}: ${WORKSPACES.map((each) => waiting[each]).join(', ')}${noAccessAt === null ? '' : `, and no access to the first at its question ${noAccessAt}`}`,
  model: ({ for: asksFor, waiting, noAccessAt }) => {
    const { max, ofEach } = PLACES[asksFor];
    const asked: Record<Workspace, number> = { ws_1: 0, ws_2: 0, ws_3: 0 };
    let left = max;

    // In turns, one of each at a time.
    for (let turn = 1; turn <= ofEach; turn++) {
      for (const each of WORKSPACES) {
        const isShut =
          each === 'ws_1' && noAccessAt !== null && turn > noAccessAt;

        if (left > 0 && turn <= waiting[each] && !isShut) {
          asked[each] += 1;
          left -= 1;
        }
      }
    }

    return { asked, twice: 0 };
  },
  driver: noting(
    async ({ for: asksFor, waiting, noAccessAt }: History, observe) => {
      const asked: Record<Workspace, number> = { ws_1: 0, ws_2: 0, ws_3: 0 };
      const all = new Set<string>();
      let twice = 0;
      const { tick } = asksGitHub({
        tasks: WORKSPACES.flatMap((workspace) =>
          Array.from({ length: waiting[workspace] }, (_, index) =>
            taskOf(asksFor, workspace, index + 1),
          ),
        ),
        closed: new Set(),
        onGitHub: new Set(),
        answering: ({ task }) => {
          const workspace = WORKSPACES[Number(task.slice(5, 6)) - 1] ?? 'ws_1';

          twice += all.has(task) ? 1 : 0;
          all.add(task);
          asked[workspace] += 1;

          if (workspace === 'ws_1' && asked.ws_1 === noAccessAt) {
            throw new UpstreamRefusalError('GitHub', 403);
          }
        },
      });

      await tick(0);

      observe('outcome', { asked, twice });
    },
  ),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'half of the places at most for one workspace',
      seen(observations, 'outcome'),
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
      name: 'nothing is said',
      law: 'half of the places at most for one workspace',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
