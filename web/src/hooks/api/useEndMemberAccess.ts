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
import {
  type AccessChange,
  type LeftAccess,
  madeAccessOf,
  withoutKnown,
} from '@/lib/member-access';
import { required } from '@/lib/required';
import type { WorkspaceToken } from '@/lib/token';

type EndingAccess = {
  readonly userId: string;
  readonly change: AccessChange;
  /** Set once the change itself went through, and only tokens are left. */
  readonly changed: boolean;
  readonly revoke: readonly WorkspaceToken[];
  /** Tokens of an earlier round that may still work, and are not tried in this one. */
  readonly unrevoked: readonly WorkspaceToken[];
  /** What the person saw and left as it is: tokens they did not tick, and trusts. */
  readonly keep: ReadonlySet<string>;
};

const change = async (
  slug: string,
  { userId, change: asked }: EndingAccess,
): Promise<void> => {
  const { error } =
    asked === 'suspend'
      ? await suspendMember({ path: { slug, userId } })
      : await changeMemberRole({
          path: { slug, userId },
          body: { role: 'member' },
        });

  if (error !== undefined) {
    throw new Error(
      messageOf(
        error,
        asked === 'suspend'
          ? 'Sorry, the member couldn’t be suspended.'
          : 'Sorry, the role couldn’t be changed.',
      ),
    );
  }
};

const revoked = async (token: WorkspaceToken): Promise<boolean> => {
  try {
    await deleteWorkspaceToken({
      path: { id: token.id },
      headers: { 'If-Match': `"${token.version}"` },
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
      () => readWorkspaceTokens(workspaceId),
      (found) =>
        queryClient.setQueryData(tokenKeys.forWorkspace(workspaceId), found),
    ),
    readOr(
      () => readOidcTrusts(slug),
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
    onSettled: () => refreshMembers(queryClient, slug),
  });
}
