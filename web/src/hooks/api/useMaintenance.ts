import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import { inboxKeys } from '@/hooks/api/useInbox';
import {
  dismissPattern,
  filePattern,
  listLinePatterns,
  type PatternMatchResponseDto,
  readGroupingSpend,
  readPattern,
  readPatternTaskDraft,
  readTaskMaintenance,
  searchTeamPatterns,
  type TaskMaintenanceResponseDto,
  unlinkPattern,
} from '@/lib/api';
import type {
  GroupingSpend,
  PatternDetail,
  LineMaintenance,
  PatternDecision,
  PatternTaskDraft,
  PatternTaskEdit,
} from '@/lib/maintenance';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

const maintenanceKeys = {
  all: (teamId: string) => ['maintenance', teamId] as const,
  spend: (teamId?: string) =>
    ['maintenance', teamId ?? null, 'grouping-spend'] as const,
  line: (teamId?: string, lineId?: string) =>
    ['maintenance', teamId ?? null, 'line', lineId ?? null] as const,
  pattern: (teamId?: string, patternId?: string) =>
    ['maintenance', teamId ?? null, 'pattern', patternId ?? null] as const,
  draft: (teamId?: string, patternId?: string) =>
    [
      'maintenance',
      teamId ?? null,
      'pattern',
      patternId ?? null,
      'task-draft',
    ] as const,
  task: (teamId?: string, taskId?: string) =>
    ['maintenance', teamId ?? null, 'task', taskId ?? null] as const,
  searched: (teamId: string, search: string) =>
    ['maintenance', teamId, 'search', search] as const,
};

const SEARCHED_AT_MOST = 5;

// The team's patterns whose summary holds each word of a search.
export const searchedPatternsQuery = (
  teamId: string,
  search: string,
): SharedQuery<
  PatternMatchResponseDto[],
  ReturnType<typeof maintenanceKeys.searched>
> =>
  queryOptions({
    queryKey: maintenanceKeys.searched(teamId, search),
    queryFn: async ({ signal }) => {
      const { data } = await searchTeamPatterns({
        path: { teamId },
        query: { search },
        signal,
        throwOnError: true,
      });
      return data.slice(0, SEARCHED_AT_MOST);
    },
  });

export function useLineMaintenance(
  teamId?: string,
  lineId?: string,
): UseQueryResult<LineMaintenance> {
  return useQuery({
    queryKey: maintenanceKeys.line(teamId, lineId),
    enabled: nonEmpty(teamId) && nonEmpty(lineId),
    queryFn: async () => {
      const { data } = await listLinePatterns({
        path: { teamId: required(teamId), lineId: required(lineId) },
        throwOnError: true,
      });
      return data;
    },
  });
}

export function useGroupingSpend(
  teamId?: string,
): UseQueryResult<GroupingSpend> {
  return useQuery({
    queryKey: maintenanceKeys.spend(teamId),
    enabled: nonEmpty(teamId),
    queryFn: async () => {
      const { data } = await readGroupingSpend({
        path: { teamId: required(teamId) },
        throwOnError: true,
      });
      return data;
    },
  });
}

export function usePattern(
  teamId?: string,
  patternId?: string,
): UseQueryResult<PatternDetail> {
  return useQuery({
    queryKey: maintenanceKeys.pattern(teamId, patternId),
    enabled: nonEmpty(teamId) && nonEmpty(patternId),
    queryFn: async () => {
      const { data } = await readPattern({
        path: { teamId: required(teamId), patternId: required(patternId) },
        throwOnError: true,
      });
      return data;
    },
  });
}

export function usePatternTaskDraft(
  teamId: string,
  patternId: string,
  enabled: boolean,
): UseQueryResult<PatternTaskDraft> {
  return useQuery({
    queryKey: maintenanceKeys.draft(teamId, patternId),
    enabled,
    queryFn: async () => {
      const { data } = await readPatternTaskDraft({
        path: { teamId, patternId },
        throwOnError: true,
      });
      return data;
    },
  });
}

export function useTaskMaintenance(
  teamId?: string,
  taskId?: string,
  enabled = true,
): UseQueryResult<TaskMaintenanceResponseDto> {
  return useQuery({
    queryKey: maintenanceKeys.task(teamId, taskId),
    enabled: enabled && nonEmpty(teamId) && nonEmpty(taskId),
    queryFn: async () => {
      const { data } = await readTaskMaintenance({
        path: { teamId: required(teamId), taskId: required(taskId) },
        throwOnError: true,
      });
      return data;
    },
  });
}

type DecidePatternInput = {
  slug: string;
  teamId: string;
  patternId: string;
  decision: PatternDecision;
  task?: PatternTaskEdit;
};

export function useDecidePattern(): UseMutationResult<
  PatternDetail,
  Error,
  DecidePatternInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      teamId,
      patternId,
      decision,
      task,
    }: DecidePatternInput) => {
      const { data } =
        decision === 'file'
          ? await filePattern({
              path: { teamId, patternId },
              body: task,
              throwOnError: true,
            })
          : await dismissPattern({
              path: { teamId, patternId },
              throwOnError: true,
            });
      return data;
    },

    onSuccess: (detail, { slug, teamId, patternId }) => {
      queryClient.setQueryData(
        maintenanceKeys.pattern(teamId, patternId),
        detail,
      );
      void queryClient.invalidateQueries({
        queryKey: maintenanceKeys.all(teamId),
      });
      void queryClient.invalidateQueries({
        queryKey: inboxKeys.forWorkspace(slug),
      });
    },
  });
}

type UnlinkPatternInput = {
  teamId: string;
  patternId: string;
};

// A person unlinks a pattern Spotlight filed with others: it is filed on its own from now on.
export function useUnlinkPattern(): UseMutationResult<
  PatternDetail,
  Error,
  UnlinkPatternInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, patternId }: UnlinkPatternInput) => {
      const { data } = await unlinkPattern({
        path: { teamId, patternId },
        throwOnError: true,
      });
      return data;
    },

    onSuccess: (detail, { teamId, patternId }) => {
      queryClient.setQueryData(
        maintenanceKeys.pattern(teamId, patternId),
        detail,
      );
      void queryClient.invalidateQueries({
        queryKey: maintenanceKeys.all(teamId),
      });
    },
  });
}
