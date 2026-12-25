import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  type ConnectionOfferResponseDto,
  type ConnectIntegrationRequestDto,
  readConnectionOffer,
} from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { required } from '@/lib/required';

export const connectionOfferKeys = {
  forTeam: (teamId?: string) => ['connection-offer', teamId ?? null] as const,
};

type Offered = Pick<ConnectIntegrationRequestDto, 'actsAs'> & {
  readonly teamId: string | undefined;
  readonly integration: string;
  readonly enabled: boolean;
};

// Read anew each time the person opens it, as they agree to what it shows.
export function useConnectionOffer({
  teamId,
  integration,
  actsAs,
  enabled,
}: Offered): UseQueryResult<ConnectionOfferResponseDto> {
  return useQuery({
    queryKey: [
      ...connectionOfferKeys.forTeam(teamId),
      integration,
      actsAs ?? 'team',
    ],
    enabled: enabled && Boolean(teamId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    meta: { persist: false },
    queryFn: async () => {
      const { data, error } = await readConnectionOffer({
        path: { teamId: required(teamId), integration },
        query: { actsAs },
      });

      if (error !== undefined || !data) {
        throw new Error(
          messageOf(
            error,
            t('common.useConnectionOffer.sorryAccessCouldntBeRead'),
          ),
        );
      }

      return data;
    },
  });
}
