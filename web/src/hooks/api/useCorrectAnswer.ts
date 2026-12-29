import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { refreshTask, type TaskRef } from '@/hooks/api/useSendMessage';
import { sendTaskMessage } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';

type Correction = TaskRef & {
  readonly body: string;
  readonly attachments: string[];
};

/** Corrects the last answer an agent gave on a task. */
export function useCorrectAnswer(): UseMutationResult<void, Error, Correction> {
  const queryClient = useQueryClient();

  return useMutation({
    // The reply box shows the reason.
    meta: { quiet: true },
    mutationFn: async ({ teamId, taskId, body, attachments }: Correction) => {
      const { error, response } = await sendTaskMessage({
        path: { teamId, taskId },
        body: { body, attachments, corrects: true },
      });

      if (!response?.ok) {
        throw new Error(messageOf(error, t('common.useCorrectAnswer.error')));
      }

      await refreshTask(queryClient, teamId);
    },
  });
}
