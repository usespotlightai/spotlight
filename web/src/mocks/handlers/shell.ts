import type { ChooseDefaultAgentRequestDto } from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { entryOf } from '@/mocks/entry';
import { api, json, noContent, notFound } from '@/mocks/http';
import { pageOf } from '@/mocks/paging';
import { scenario } from '@/mocks/scenario';
import { world } from '@/mocks/world';
import { avatars, WORKSPACE_AVATAR } from '@/mocks/world/avatars';
import { withHandMoves } from '@/mocks/world/hand-moves';
import { pullRequestSummaryOf } from '@/mocks/world/pull-request-summaries';
import { runsOfAnyTask } from '@/mocks/world/run-stories';
import { serversOfTask } from '@/mocks/world/sandbox-servers';
import { settingsWorld } from '@/mocks/world/settings';

const workspaceAs = () => ({
  ...world().workspace,
  avatarUrl: avatars().get(WORKSPACE_AVATAR) ?? world().workspace.avatarUrl,
  teams: world().workspace.teams.map((team) => ({
    ...team,
    avatarUrl: avatars().get(team.id) ?? team.avatarUrl,
  })),
  setupStatus: settingsWorld().settingUp.includes(world().workspace.id)
    ? ('pending' as const)
    : ('done' as const),
  role:
    scenario().account === 'member'
      ? ('member' as const)
      : world().workspace.role,
});

const completedStationsOf = (teamId: string, lineId: string | null) =>
  new Set(
    (world().lines[teamId] ?? [])
      .filter((line) => !nonEmpty(lineId) || line.id === lineId)
      .flatMap((line) => line.stations)
      .filter((station) => station.kind === 'completed')
      .map((station) => station.id),
  );

export const shellHandlers = [
  api.get('/workspaces', () =>
    json(scenario().account === 'no-workspace' ? [] : [workspaceAs()]),
  ),

  api.get('/workspaces/:slug', ({ params }) =>
    params.slug === world().workspace.slug &&
    scenario().account !== 'no-workspace'
      ? json(workspaceAs())
      : notFound(),
  ),

  api.get('/teams/:teamId/lines', ({ params }) => {
    const lines = entryOf(world().lines, String(params.teamId));
    return lines ? json(lines) : notFound();
  }),

  api.put<ChooseDefaultAgentRequestDto>(
    '/teams/:teamId/lines/:lineId/default-agent',
    async ({ params, request }) => {
      const teamId = String(params.teamId);
      const { lines } = world();
      const { agent } = await request.json();

      if (!lines[teamId]?.some((each) => each.id === params.lineId)) {
        return notFound();
      }

      lines[teamId] = lines[teamId].map((each) =>
        each.id === params.lineId ? { ...each, defaultAgent: agent } : each,
      );

      return noContent();
    },
  ),

  api.get('/teams/:teamId/members', ({ params }) =>
    json(world().members[String(params.teamId)] ?? []),
  ),

  api.get('/teams/:teamId/board-changes', ({ params }) => {
    const teamId = String(params.teamId);
    const completed = completedStationsOf(teamId, null);

    return json({
      whole: true,
      tasks: (world().tasks[teamId] ?? [])
        .filter((task) => !completed.has(task.stationId))
        .map((task, at) => ({
          rank: String(at).padStart(6, '0'),
          task: withHandMoves(teamId, task),
        })),
      removed: [],
      position: '1.0.member',
    });
  }),

  api.get('/teams/:teamId/tasks', ({ params, request }) => {
    const teamId = String(params.teamId);
    const query = new URL(request.url).searchParams;
    const lineId = query.get('lineId');
    const completed = completedStationsOf(teamId, lineId);
    const words = (query.get('search') ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const tasks = (world().tasks[teamId] ?? [])
      .filter((task) => {
        const text = `${task.title}\n${task.description ?? ''}`.toLowerCase();

        return words.every((word) => text.includes(word));
      })
      .map((task) => withHandMoves(teamId, task));

    return json(
      query.get('state') === 'completed-station'
        ? pageOf(
            tasks.filter((task) => completed.has(task.stationId)),
            request,
            (task) => task.id,
          )
        : {
            items: tasks.filter(
              (task) => !completedStationsOf(teamId, null).has(task.stationId),
            ),
            next: null,
          },
    );
  }),

  api.get('/teams/:teamId/tasks/:taskId', ({ params }) => {
    const teamId = String(params.teamId);
    const task = world().tasks[teamId]?.find(
      (each) => each.id === String(params.taskId),
    );
    return task ? json(withHandMoves(teamId, task)) : notFound();
  }),

  api.get('/teams/:teamId/tasks/:taskId/runs', ({ params }) =>
    json(runsOfAnyTask(String(params.taskId))),
  ),

  api.get('/teams/:teamId/board/pull-requests', ({ params }) => {
    const teamId = String(params.teamId);
    const completed = completedStationsOf(teamId, null);

    return json(
      (world().tasks[teamId] ?? [])
        .filter((task) => !completed.has(task.stationId))
        .flatMap((task) =>
          task.pullRequests.map((url) => ({
            ...pullRequestSummaryOf(url, task),
            taskId: task.id,
          })),
        ),
    );
  }),

  api.get('/teams/:teamId/tasks/:taskId/pull-requests', ({ params }) => {
    const task = world().tasks[String(params.teamId)]?.find(
      (each) => each.id === String(params.taskId),
    );
    return task
      ? json(task.pullRequests.map((url) => pullRequestSummaryOf(url, task)))
      : notFound();
  }),

  api.get('/teams/:teamId/tasks/:taskId/servers', ({ params }) => {
    const task = world().tasks[String(params.teamId)]?.find(
      (each) => each.id === String(params.taskId),
    );
    return task ? json(serversOfTask(task.id)) : notFound();
  }),

  api.post('/server-starts', () => json({ outcome: 'started' }, 201)),
];
