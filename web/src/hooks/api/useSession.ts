import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { authClient } from '@/lib/authClient';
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

// A timeout, a rate limit or a gateway status (502, 503, 504) means the API
// did not answer: try again later. A 500 is the API's own answer, an error to
// show, not an outage.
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
    throw new Error(error.message ?? 'Sorry, your session could not be read.');
  }

  if (data === null) {
    return null;
  }

  // Anything but a session or null (an HTML page with a 200, say) is not the
  // API's answer.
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
