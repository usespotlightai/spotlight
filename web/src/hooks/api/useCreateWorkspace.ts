import {
  noop,
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { workspaceQuery } from '@/hooks/api/useWorkspace';
import { workspaceKeys } from '@/hooks/api/useWorkspaces';
import {
  createWorkspaceWithTeam,
  type SignupSurveyRequestDto,
  type CreatedWorkspaceResponseDto,
} from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';

export type CreateWorkspaceInput = {
  name: string;
  slug: string;
  teamName: string;
  survey: SignupSurveyRequestDto;
};

export function useCreateWorkspace(): UseMutationResult<
  CreatedWorkspaceResponseDto,
  Error,
  CreateWorkspaceInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['workspaces', 'create'],
    mutationFn: async ({
      name,
      slug,
      teamName,
      survey,
    }: CreateWorkspaceInput) => {
      const { data, error, response } = await createWorkspaceWithTeam({
        body: { name, slug, teamName, survey },
      });

      if (data) {
        return data;
      }

      throw new Error(
        response?.status === 409
          ? t('common.useCreateWorkspace.thisWorkspaceURLIsAlready')
          : messageOf(
              error,
              t('common.useCreateWorkspace.sorryTheWorkspaceCouldntBe'),
            ),
      );
    },
    onSuccess: (workspace) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: workspaceKeys.all }),
        queryClient.query(workspaceQuery(workspace.slug)).catch(noop),
      ]),
  });
}
