import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { deviceKeys } from '@/hooks/api/useDeviceCode';
import { authClient } from '@/lib/authClient';
import { LOGIN_COMMAND } from '@/lib/cli-command';
import {
  type DeviceDecision,
  type DeviceStatus,
  TOO_MANY_ATTEMPTS,
} from '@/lib/device';
import { t } from '@/lib/i18n';

const DECIDED: Record<DeviceDecision, DeviceStatus> = {
  approve: 'approved',
  deny: 'denied',
};

const NO_LONGER_OPEN = 400;

const REASONS: Record<number, string> = {
  403: t('common.useDecideDevice.sorryAnotherAccountOpenedThis', {
    command: LOGIN_COMMAND,
  }),
  429: TOO_MANY_ATTEMPTS,
};

export function useDecideDevice(
  userCode: string,
): UseMutationResult<DeviceStatus | null, Error, DeviceDecision> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (
      decision: DeviceDecision,
    ): Promise<DeviceStatus | null> => {
      const decide =
        decision === 'approve'
          ? authClient.device.approve
          : authClient.device.deny;
      const { error } = await decide({ userCode });

      if (error?.status === NO_LONGER_OPEN) {
        return null;
      }

      if (error) {
        throw new Error(
          REASONS[error.status] ??
            t('common.useDecideDevice.sorryTheDecisionCouldntBe'),
        );
      }

      return DECIDED[decision];
    },
    onSuccess: (status) =>
      queryClient.setQueryData(deviceKeys.byUserCode(userCode), status),
  });
}
