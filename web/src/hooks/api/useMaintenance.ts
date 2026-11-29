import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';

import { inboxKeys } from '@/hooks/api/useInbox';
import {
  dismissCorrectionPattern,
  fileCorrectionPattern,
  listCorrectionPatterns,
  readCorrectionPattern,
  readTaskMaintenance,
  type TaskMaintenanceResponseDto,
} from '@/lib/api';
import type {
  CorrectionPatternDetail,
  LineMaintenance,
  PatternDecision,
} from '@/lib/maintenance';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

const maintenanceKeys = {
  all: (teamId: string) => ['maintenance', teamId] as const,
  line: (teamId?: string, lineId?: string) =>
    ['maintenance', teamId ?? null, 'line', lineId ?? null] as const,
  pattern: (teamId?: string, patternId?: string) =>
    ['maintenance', teamId ?? null, 'pattern', patternId ?? null] as const,
  task: (teamId?: string, taskId?: string) =>
    ['maintenance', teamId ?? null, 'task', taskId ?? null] as const,
};

export function useLineMaintenance(
  teamId?: string,
  lineId?: string,
): UseQueryResult<LineMaintenance> {
  return useQuery({
    queryKey: maintenanceKeys.line(teamId, lineId),
    enabled: nonEmpty(teamId) && nonEmpty(lineId),
    queryFn: async () => {
      const { data } = await listCorrectionPatterns({
        path: { teamId: required(teamId), lineId: required(lineId) },
        throwOnError: true,
      });
      return data;
    },
  });
}

export function useCorrectionPattern(
  teamId?: string,
  patternId?: string,
): UseQueryResult<CorrectionPatternDetail> {
  return useQuery({
    queryKey: maintenanceKeys.pattern(teamId, patternId),
    enabled: nonEmpty(teamId) && nonEmpty(patternId),
    queryFn: async () => {
      const { data } = await readCorrectionPattern({
        path: { teamId: required(teamId), patternId: required(patternId) },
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
};

export function useDecidePattern(): UseMutationResult<
  CorrectionPatternDetail,
  Error,
  DecidePatternInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, patternId, decision }: DecidePatternInput) => {
      const decide =
        decision === 'file' ? fileCorrectionPattern : dismissCorrectionPattern;
      const { data } = await decide({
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
