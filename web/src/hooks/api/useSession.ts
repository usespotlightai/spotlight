import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { authClient } from '@/lib/authClient';
import { t } from '@/lib/i18n';
import { isRecord } from '@/lib/record';
import { isGatewayStatus } from '@/lib/request-failure';
import {
  retryWhileUnreachable,
  ServerUnreachable,
  unreachableRetryDelay,
} from '@/lib/server-outage';

export interface SessionUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly image: string | null;
}

export interface Session {
  readonly user: SessionUser;
}

export const sessionQueryKey = ['auth', 'session'] as const;

const SIGNED_OUT_STATUSES = new Set([401]);

const isUnreachableStatus = (status: number): boolean =>
  status === 408 || status === 429 || isGatewayStatus(status);

const askForSession = async () => {
  try {
    return await authClient.getSession();
  } catch {
    throw new ServerUnreachable();
  }
};

const readSession = async (): Promise<Session | null> => {
  const { data, error } = await askForSession();

  if (error) {
    if (SIGNED_OUT_STATUSES.has(error.status)) {
      return null;
    }
    if (isUnreachableStatus(error.status)) {
      throw new ServerUnreachable();
    }
    throw new Error(
      error.message ?? t('common.useSession.sorryYourSessionCouldNot'),
    );
  }

  if (data === null) {
    return null;
  }

  const answered: unknown = data;
  if (!isRecord(answered) || !isRecord(answered.user)) {
    throw new ServerUnreachable();
  }

  const { id, name, email, image } = data.user;

  return { user: { id, name, email, image: image ?? null } };
};

export function useSession(): UseQueryResult<Session | null> {
  return useQuery({
    queryKey: sessionQueryKey,
    queryFn: readSession,
    retry: retryWhileUnreachable(1),
    retryDelay: unreachableRetryDelay,
  });
}
