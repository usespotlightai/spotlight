import { keepPreviousData, useQueries } from '@tanstack/react-query';

import { tasksQuery } from '@/hooks/api/taskQueries';
import { linesQuery } from '@/hooks/api/useLines';
import { searchedCompletedTasksQuery } from '@/hooks/api/useTasks';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useSearchedSections } from '@/hooks/useSearchedSections';
import { useTaskWrites } from '@/hooks/useTaskWrites';
import {
  type CommandSection,
  completedTaskTargets,
  lineTargets,
  navigationTargets,
  settingsTargets,
  stationTargets,
  taskTargets,
} from '@/lib/commands/targets';
import { t } from '@/lib/i18n';
import type { Role } from '@/lib/role';
import { withWrites } from '@/lib/task-writes';
import type { Team } from '@/lib/team';

type CommandWorkspace = {
  readonly role: Role;
  readonly teams: readonly Team[];
};

const SEARCH_AFTER_MS = 250;
const SEARCHED_FROM = 2;

export function useCommandSections(
  slug: string,
  workspace: CommandWorkspace,
  open: boolean,
  search: string,
): CommandSection[] {
  const { teams } = workspace;
  const writes = useTaskWrites();
  const searched = useDebouncedValue(search.trim(), SEARCH_AFTER_MS);
  const lines = useQueries({
    queries: teams.map((team) => ({ ...linesQuery(team.id), enabled: open })),
  });
  const tasks = useQueries({
    queries: teams.map((team) => ({ ...tasksQuery(team.id), enabled: open })),
  });
  const searching = open && searched.length >= SEARCHED_FROM;
  const found = useSearchedSections(slug, teams, searching, searched);
  const completed = useQueries({
    queries: teams.map((team) => ({
      ...searchedCompletedTasksQuery(team.id, searched),
      enabled: searching,
      placeholderData: keepPreviousData,
    })),
  });

  return [
    {
      section: 'Navigation',
      heading: t('common.useCommandSections.navigation'),
      targets: navigationTargets(slug, teams),
    },
    {
      section: 'Lines',
      heading: t('common.useCommandSections.lines'),
      targets: teams.flatMap((team, at) =>
        lineTargets(slug, team, lines[at]?.data ?? []),
      ),
    },
    {
      section: 'Stations',
      heading: t('common.useCommandSections.stations'),
      targets: teams.flatMap((team, at) =>
        stationTargets(slug, team, lines[at]?.data ?? []),
      ),
    },
    {
      section: 'Tasks',
      heading: t('common.useCommandSections.tasks'),
      targets: teams.flatMap((team, at) =>
        taskTargets(
          slug,
          team,
          withWrites(
            tasks[at]?.data ?? [],
            writes.filter((each) => each.teamId === team.id),
          ),
          lines[at]?.data ?? [],
        ),
      ),
    },
    {
      heading: t('common.useCommandSections.completedTasks'),
      targets: teams.flatMap((team, at) =>
        completedTaskTargets(
          slug,
          team,
          (completed[at]?.data ?? []).filter(
            (task) => !tasks[at]?.data?.some((each) => each.id === task.id),
          ),
        ),
      ),
    },
    ...found,
    {
      heading: t('common.useCommandSections.settings'),
      targets: settingsTargets(slug, workspace.role, teams),
    },
  ];
}
