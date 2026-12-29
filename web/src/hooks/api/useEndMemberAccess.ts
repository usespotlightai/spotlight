import {
  type QueryClient,
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { refreshMembers } from '@/hooks/api/refreshMembers';
import { oidcTrustKeys, readOidcTrusts } from '@/hooks/api/useOidcTrusts';
import {
  inviteKeys,
  readWorkspaceInvites,
} from '@/hooks/api/useWorkspaceInvites';
import { readWorkspaceTokens, tokenKeys } from '@/hooks/api/useWorkspaceTokens';
import {
  changeMemberRole,
  deleteWorkspaceToken,
  revokeInvite,
  suspendMember,
} from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import {
  type AccessChange,
  type LeftAccess,
  madeAccessOf,
  type RevocableAccess,
  wordingOf,
  withoutKnown,
} from '@/lib/member-access';
import type { WorkspaceInvite } from '@/lib/members';
import { sentRequestOf } from '@/lib/request-failure';
import { required } from '@/lib/required';
import { ANSWER_WITHIN_MS } from '@/lib/saved-queue';
import type { WorkspaceToken } from '@/lib/token';

type EndingAccess = {
  readonly userId: string;
  readonly name: string;
  readonly change: AccessChange;
  /** Set once the change itself went through, and only revoking is left. */
  readonly changed: boolean;
  readonly revoke: RevocableAccess;
  /** What may still work from an earlier round, and is not tried in this one. */
  readonly unrevoked: RevocableAccess;
  /** What the person saw and left as it is: tokens and invites that stay, and trusts. */
  readonly keep: ReadonlySet<string>;
};

const inTime = (): AbortSignal => AbortSignal.timeout(ANSWER_WITHIN_MS);

const REFUSED: Record<AccessChange, string> = {
  suspend: t('common.useEndMemberAccess.suspendError'),
  'make-member': t('common.useEndMemberAccess.changeRoleError'),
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

const revokeToken = async (token: WorkspaceToken): Promise<boolean> => {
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

type InviteAnswer = 'revoked' | 'refused' | 'failed';

const askToRevoke = async (
  slug: string,
  { id }: WorkspaceInvite,
): Promise<InviteAnswer> => {
  const { error } = await revokeInvite({
    path: { slug, inviteId: id },
    signal: inTime(),
  });

  if (error === undefined) {
    return 'revoked';
  }

  return sentRequestOf(error)?.status === 409 ? 'refused' : 'failed';
};

// Refused once, the invite may only have changed meanwhile. Refused twice, it was accepted.
const revokeOrAskAgain = async (
  slug: string,
  invite: WorkspaceInvite,
): Promise<InviteAnswer> => {
  const answer = await askToRevoke(slug, invite);

  return answer === 'refused' ? askToRevoke(slug, invite) : answer;
};

type Failing = RevocableAccess & {
  readonly refused: readonly WorkspaceInvite[];
};

const revokeAll = async (
  slug: string,
  { tokens, invites }: RevocableAccess,
): Promise<Failing> => {
  const [gone, answers] = await Promise.all([
    Promise.all(tokens.map(revokeToken)),
    Promise.all(invites.map((each) => revokeOrAskAgain(slug, each))),
  ]);

  return {
    tokens: tokens.filter((_, at) => !gone[at]),
    invites: invites.filter((_, at) => answers[at] !== 'revoked'),
    refused: invites.filter((_, at) => answers[at] === 'refused'),
  };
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
  failing: Failing,
): Promise<LeftAccess> => {
  const [tokens, trusts, invites] = await Promise.all([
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
    readOr(
      () => readWorkspaceInvites(slug, inTime()),
      (found) => queryClient.setQueryData(inviteKeys.forWorkspace(slug), found),
    ),
  ]);
  const found = withoutKnown(
    madeAccessOf(ending.userId, {
      tokens: tokens ?? [],
      trusts: trusts ?? [],
      invites: invites ?? [],
    }),
    ending.keep,
  );

  const isOpen = ({ id }: WorkspaceInvite) =>
    invites?.some((each) => each.id === id) ?? true;

  return {
    tokens: tokens === null ? failing.tokens : found.tokens,
    trusts: found.trusts,
    invites: invites === null ? failing.invites : found.invites,
    accepted: failing.refused.filter((each) => !isOpen(each)),
    unread: {
      tokens: tokens === null,
      trusts: trusts === null,
      invites: invites === null,
    },
  };
};

/**
 * Ends what a person may do, then revokes the tokens and invites picked. All of
 * it is read again last: until its token is revoked, a holder of one can still
 * make another, and an invite can be sent just before the change.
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

      const failing = await revokeAll(slug, ending.revoke);

      return leftOf(queryClient, slug, required(workspaceId), ending, {
        tokens: [...failing.tokens, ...ending.unrevoked.tokens],
        invites: [...failing.invites, ...ending.unrevoked.invites],
        refused: failing.refused,
      });
    },
    // Not returned: a list that is slow to come would keep the dialog from closing.
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: inviteKeys.forWorkspace(slug),
      });
      void refreshMembers(queryClient, slug);
    },
  });
}
