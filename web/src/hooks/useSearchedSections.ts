import { keepPreviousData, useQueries } from '@tanstack/react-query';

import { chatsQuery, searchedChatsQuery } from '@/hooks/api/useChats';
import { searchedPatternsQuery } from '@/hooks/api/useMaintenance';
import { searchedMemoriesQuery } from '@/hooks/api/useTeamMemories';
import { searchedTeamRunsQuery, teamRunsQuery } from '@/hooks/api/useTeamRuns';
import {
  chatTargets,
  memoryTargets,
  patternTargets,
  runTargets,
} from '@/lib/commands/searched-targets';
import type { CommandSection } from '@/lib/commands/targets';
import { foundInLists } from '@/lib/found-in-lists';
import { t } from '@/lib/i18n';
import type { Team } from '@/lib/team';

type Searched<T> = { readonly data?: readonly T[] };

const each = <T>(
  teams: readonly Team[],
  found: readonly Searched<T>[],
  targetsOf: (team: Team, items: readonly T[]) => CommandSection['targets'],
): CommandSection['targets'] =>
  teams.flatMap((team, at) => targetsOf(team, found[at]?.data ?? []));

// What the server finds for a search in each team: its chats, memories, patterns
// and runs. Each team's context checks the person may see them. The chats and runs
// that this browser saved are found too, so a search also works offline.
export function useSearchedSections(
  slug: string,
  teams: readonly Team[],
  searching: boolean,
  search: string,
): CommandSection[] {
  const shared = { enabled: searching, placeholderData: keepPreviousData };
  const chats = useQueries({
    queries: teams.map((team) => ({
      ...searchedChatsQuery(team.id, search),
      ...shared,
    })),
  });
  const memories = useQueries({
    queries: teams.map((team) => ({
      ...searchedMemoriesQuery(team.id, search),
      ...shared,
    })),
  });
  const patterns = useQueries({
    queries: teams.map((team) => ({
      ...searchedPatternsQuery(team.id, search),
      ...shared,
    })),
  });
  const runs = useQueries({
    queries: teams.map((team) => ({
      ...searchedTeamRunsQuery(team.id, search),
      ...shared,
    })),
  });

  const savedChats = useQueries({
    queries: teams.map((team) => ({ ...chatsQuery(team.id), enabled: false })),
  });
  const savedRuns = useQueries({
    queries: teams.map((team) => ({
      ...teamRunsQuery(team.id),
      enabled: false,
    })),
  });

  return [
    {
      heading: t('common.useSearchedSections.chats'),
      targets: teams.flatMap((team, at) =>
        chatTargets(
          slug,
          team,
          foundInLists(searching ? search : '', {
            server: chats[at]?.data,
            saved: savedChats[at]?.data,
            textOf: (chat) => chat.title,
          }),
        ),
      ),
    },
    {
      heading: t('common.useSearchedSections.memories'),
      targets: each(teams, memories, (team, items) =>
        memoryTargets(slug, team, items),
      ),
    },
    {
      heading: t('common.useSearchedSections.patterns'),
      targets: each(teams, patterns, (team, items) =>
        patternTargets(slug, team, items),
      ),
    },
    {
      heading: t('common.useSearchedSections.runs'),
      targets: teams.flatMap((team, at) =>
        runTargets(
          slug,
          team,
          foundInLists(searching ? search : '', {
            server: runs[at]?.data,
            saved: savedRuns[at]?.data,
            textOf: (run) => `${run.taskTitle ?? ''} ${run.id}`,
          }),
        ),
      ),
    },
  ];
}
