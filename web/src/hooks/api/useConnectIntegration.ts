import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { connectionOfferKeys } from '@/hooks/api/useConnectionOffer';
import {
  type ConnectIntegrationRequestDto,
  connectIntegration,
  type OAuth2StartResponseDto,
} from '@/lib/api';
import { desktopApp } from '@/lib/desktop';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { required } from '@/lib/required';

type Connecting = ConnectIntegrationRequestDto & { integration: string };

export function useConnectIntegration(
  teamId: string | undefined,
): UseMutationResult<OAuth2StartResponseDto, Error, Connecting> {
  const queryClient = useQueryClient();

  return useMutation({
    // The dialog shows the reason beside the list that the person has to look at again.
    meta: { quiet: true },
    mutationFn: async ({ integration, ...body }: Connecting) => {
      const { data, error } = await connectIntegration({
        path: { teamId: required(teamId), integration },
        body,
      });

      if (error !== undefined || !data) {
        throw new Error(
          messageOf(
            error,
            t('common.useConnectIntegration.sorryTheAccountCouldntBe'),
          ),
        );
      }

      return data;
    },
    // The integration may have changed, so the person has to look again.
    onError: () =>
      queryClient.invalidateQueries({
        queryKey: connectionOfferKeys.forTeam(teamId),
      }),
    onSuccess: (data) => {
      const app = desktopApp();

      if (app) {
        app.authorize(data.url);
      } else {
        window.location.href = data.url;
      }
    },
  });
}
