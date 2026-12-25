import {
  type QueryClient,
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { refreshMembers } from '@/hooks/api/refreshMembers';
import { oidcTrustKeys, readOidcTrusts } from '@/hooks/api/useOidcTrusts';
import { readWorkspaceTokens, tokenKeys } from '@/hooks/api/useWorkspaceTokens';
import {
  changeMemberRole,
  deleteWorkspaceToken,
  suspendMember,
} from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import {
  type AccessChange,
  type LeftAccess,
  madeAccessOf,
  wordingOf,
  withoutKnown,
} from '@/lib/member-access';
import { sentRequestOf } from '@/lib/request-failure';
import { required } from '@/lib/required';
import { ANSWER_WITHIN_MS } from '@/lib/saved-queue';
import type { WorkspaceToken } from '@/lib/token';

type EndingAccess = {
  readonly userId: string;
  readonly name: string;
  readonly change: AccessChange;
  /** Set once the change itself went through, and only tokens are left. */
  readonly changed: boolean;
  readonly revoke: readonly WorkspaceToken[];
  /** Tokens of an earlier round that may still work, and are not tried in this one. */
  readonly unrevoked: readonly WorkspaceToken[];
  /** What the person saw and left as it is: tokens they did not tick, and trusts. */
  readonly keep: ReadonlySet<string>;
};

const inTime = (): AbortSignal => AbortSignal.timeout(ANSWER_WITHIN_MS);

const REFUSED: Record<AccessChange, string> = {
  suspend: t('common.useEndMemberAccess.couldNotSuspend'),
  'make-member': t('common.useEndMemberAccess.couldNotChangeTheRole'),
};

const change = async (
  slug: string,
  { userId, name, change: asked }: EndingAccess,
): Promise<void> => {
  const signal = inTime();
  const { error } =
    asked === 'suspend'
      ? await suspendMember({ path: { slug, userId }, signal })
      : await changeMemberRole({
          path: { slug, userId },
          body: { role: 'member' },
          signal,
        });

  if (error === undefined) {
    return;
  }

  // Without an answer nobody knows whether it was done. Asking again is safe.
  const unanswered = signal.aborted || sentRequestOf(error)?.status === null;

  throw new Error(
    unanswered
      ? wordingOf(asked).unanswered(name)
      : messageOf(error, REFUSED[asked]),
  );
};

const revoked = async (token: WorkspaceToken): Promise<boolean> => {
  try {
    await deleteWorkspaceToken({
      path: { id: token.id },
      headers: { 'If-Match': `"${token.version}"` },
      signal: inTime(),
      throwOnError: true,
    });

    return true;
  } catch {
    return false;
  }
};

const readOr = async <T>(
  read: () => Promise<T>,
  keep: (found: T) => void,
): Promise<T | null> => {
  try {
    const found = await read();
    keep(found);

    return found;
  } catch {
    return null;
  }
};

const leftOf = async (
  queryClient: QueryClient,
  slug: string,
  workspaceId: string,
  ending: EndingAccess,
  failing: readonly WorkspaceToken[],
): Promise<LeftAccess> => {
  const [tokens, trusts] = await Promise.all([
    readOr(
      () => readWorkspaceTokens(workspaceId, inTime()),
      (found) =>
        queryClient.setQueryData(tokenKeys.forWorkspace(workspaceId), found),
    ),
    readOr(
      () => readOidcTrusts(slug, inTime()),
      (found) =>
        queryClient.setQueryData(oidcTrustKeys.forWorkspace(slug), found),
    ),
  ]);
  const found = withoutKnown(
    madeAccessOf(ending.userId, tokens ?? [], trusts ?? []),
    ending.keep,
  );

  return {
    tokens: tokens === null ? failing : found.tokens,
    trusts: found.trusts,
    unread: { tokens: tokens === null, trusts: trusts === null },
  };
};

/**
 * Ends what a person may do, then revokes the tokens picked. The tokens and
 * trusts are read again last: until its token is revoked, a holder of one can
 * still make another.
 */
export function useEndMemberAccess(
  slug: string,
  workspaceId: string | undefined,
): UseMutationResult<LeftAccess, Error, EndingAccess> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (ending: EndingAccess) => {
      if (!ending.changed) {
        await change(slug, ending);
      }

      const answers = await Promise.all(
        ending.revoke.map(async (token) => ({
          token,
          gone: await revoked(token),
        })),
      );

      return leftOf(queryClient, slug, required(workspaceId), ending, [
        ...answers.flatMap(({ token, gone }) => (gone ? [] : [token])),
        ...ending.unrevoked,
      ]);
    },
    // Not returned: a list that is slow to come would keep the dialog from closing.
    onSettled: () => {
      void refreshMembers(queryClient, slug);
    },
  });
}
