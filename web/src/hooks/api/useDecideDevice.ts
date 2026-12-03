import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { deviceKeys } from '@/hooks/api/useDeviceCode';
import { authClient } from '@/lib/authClient';
import {
  type DeviceDecision,
  type DeviceStatus,
  TOO_MANY_ATTEMPTS,
} from '@/lib/device';

const DECIDED: Record<DeviceDecision, DeviceStatus> = {
  approve: 'approved',
  deny: 'denied',
};

const NO_LONGER_OPEN = 400;

const REASONS: Record<number, string> = {
  403: 'Sorry, another account opened this code. Please run spotlight login again.',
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
            'Sorry, the decision couldn’t be saved. Please try again.',
        );
      }

      return DECIDED[decision];
    },
    onSuccess: (status) =>
      queryClient.setQueryData(deviceKeys.byUserCode(userCode), status),
  });
}
