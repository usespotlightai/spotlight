import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { authClient } from '@/lib/authClient';
import { isRecord } from '@/lib/record';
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

// Statuses a proxy, a gateway or a restarting server sends: try again later.
const UNREACHABLE_STATUSES = new Set([408, 429, 502, 503, 504]);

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
    if (UNREACHABLE_STATUSES.has(error.status) || error.status >= 500) {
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
