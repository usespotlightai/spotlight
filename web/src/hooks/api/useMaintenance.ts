import {
  type QueryClient,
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
  openLeftCandidatePullRequest,
  listLinePatterns,
  type PatternMatchResponseDto,
  readGroupingSpend,
  readPattern,
  readPatternTaskDraft,
  listTaskCorrections,
  readTaskMaintenance,
  restoreCorrection,
  retractCorrection,
  searchTeamPatterns,
  type TaskMaintenanceResponseDto,
  unlinkPattern,
} from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import type {
  GroupingSpend,
  PatternDetail,
  LineMaintenance,
  PatternDecision,
  PatternTaskDraft,
  PatternTaskEdit,
  TaskCorrection,
} from '@/lib/maintenance';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

const refused = (error: unknown): Error =>
  new Error(messageOf(error, t('common.useMaintenance.saveError')));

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
  corrections: (teamId?: string, taskId?: string) =>
    [
      'maintenance',
      teamId ?? null,
      'task',
      taskId ?? null,
      'corrections',
    ] as const,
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

// The task's corrections that count against its runs, and those its team retracted.
export function useTaskCorrections(
  teamId?: string,
  taskId?: string,
): UseQueryResult<TaskCorrection[]> {
  return useQuery({
    queryKey: maintenanceKeys.corrections(teamId, taskId),
    enabled: nonEmpty(teamId) && nonEmpty(taskId),
    queryFn: async () => {
      const { data } = await listTaskCorrections({
        path: { teamId: required(teamId), taskId: required(taskId) },
        throwOnError: true,
      });
      return data;
    },
  });
}

// The page may be older than the refusal: read anew, it says what this person may do now.
const rereadRefused = (queryClient: QueryClient, teamId: string): void => {
  void queryClient.invalidateQueries({ queryKey: maintenanceKeys.all(teamId) });
};

type RetractCorrectionInput = {
  teamId: string;
  taskId: string;
  correctionId: string;
  retracted: boolean;
};

// A person retracts a correction as no fault of the agent's, or undoes that.
export function useRetractCorrection(): UseMutationResult<
  TaskCorrection,
  Error,
  RetractCorrectionInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      teamId,
      correctionId,
      retracted,
    }: RetractCorrectionInput) => {
      const path = { teamId, correctionId };
      const { data, error } = retracted
        ? await retractCorrection({ path })
        : await restoreCorrection({ path });
      if (!data) {
        throw refused(error);
      }
      return data;
    },

    onSuccess: (correction, { teamId, taskId }) => {
      queryClient.setQueryData<TaskCorrection[]>(
        maintenanceKeys.corrections(teamId, taskId),
        (listed) =>
          listed?.map((each) =>
            each.id === correction.id ? correction : each,
          ),
      );
      void queryClient.invalidateQueries({
        queryKey: maintenanceKeys.all(teamId),
      });
    },

    onError: (_error, { teamId }) => rereadRefused(queryClient, teamId),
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
      const { data, error } =
        decision === 'file'
          ? await filePattern({ path: { teamId, patternId }, body: task })
          : await dismissPattern({ path: { teamId, patternId } });
      if (!data) {
        throw refused(error);
      }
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

    onError: (_error, { teamId }) => rereadRefused(queryClient, teamId),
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
      const { data, error } = await unlinkPattern({
        path: { teamId, patternId },
      });
      if (!data) {
        throw refused(error);
      }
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

    onError: (_error, { teamId }) => rereadRefused(queryClient, teamId),
  });
}

type OpenLeftCandidateInput = {
  teamId: string;
  searchId: string;
};

// A person opens the config pull request of the candidate a search left to them.
export function useOpenLeftCandidatePullRequest(): UseMutationResult<
  unknown,
  Error,
  OpenLeftCandidateInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, searchId }: OpenLeftCandidateInput) => {
      const { error } = await openLeftCandidatePullRequest({
        path: { teamId, searchId },
      });
      if (error !== undefined) {
        throw refused(error);
      }
    },

    onSuccess: (_, { teamId }) => {
      void queryClient.invalidateQueries({
        queryKey: maintenanceKeys.all(teamId),
      });
    },
  });
}
