import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { inviteKeys } from '@/hooks/api/useWorkspaceInvites';
import { readInvite, type InvitePreviewResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { required } from '@/lib/required';

export function useInvite(
  token: string | undefined,
  viewerId: string | undefined,
): UseQueryResult<InvitePreviewResponseDto | null> {
  return useQuery({
    queryKey: inviteKeys.preview(token, viewerId),
    enabled: Boolean(token),
    retry: false,
    queryFn: async () => {
      const { data, response } = await readInvite({
        path: { token: required(token) },
      });

      if (response?.status === 404) {
        return null;
      }
      if (!data) {
        throw new Error(t('common.useInvite.loadError'));
      }
      return data;
    },
  });
}
