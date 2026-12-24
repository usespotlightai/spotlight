import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { unsubscribeFromPush } from '@/lib/api';
import { authClient } from '@/lib/authClient';
import { isToldAbout } from '@/lib/inbox-writes';
import { currentPushSubscription } from '@/lib/notifications';
import { forgetQueryCache } from '@/lib/query-cache';
import { savedInboxWrites } from '@/lib/saved-inbox-writes';
import { savedTaskWrites } from '@/lib/saved-task-writes';
import { unsentWords } from '@/lib/task-writes';

const withoutPush = async () => {
  const subscription = await currentPushSubscription();

  if (!subscription) {
    return;
  }

  const { endpoint } = subscription;
  await subscription.unsubscribe();
  await unsubscribeFromPush({ body: { endpoint } });
};

const toldUnsent = new Set<string>();

export function useSignOut(): UseMutationResult<void, Error, void> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['auth', 'sign-out'],
    mutationFn: async () => {
      const tasks = savedTaskWrites(queryClient);
      const inbox = savedInboxWrites(queryClient);
      const [changes, sends] = await Promise.all([
        tasks.flush(),
        inbox.flush(),
      ]);
      const unsent = [...changes, ...sends.filter(isToldAbout)];

      if (unsent.some((each) => !toldUnsent.has(each.id))) {
        for (const each of unsent) {
          toldUnsent.add(each.id);
        }

        throw new Error(
          `${unsentWords(unsent.length)}. Log out again to discard ${unsent.length === 1 ? 'it' : 'them'}.`,
        );
      }

      await withoutPush().catch(() => undefined);
      const { error } = await authClient.signOut();
      if (error) {
        throw new Error(
          error.message ?? 'Sorry, sign-out failed. Please try again.',
        );
      }
      await Promise.all([tasks.forget(), inbox.forget()]);
    },
    onSuccess: () => {
      queryClient.clear();
      void forgetQueryCache();
    },
  });
}
