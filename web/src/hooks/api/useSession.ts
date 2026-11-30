import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { authClient } from '@/lib/authClient';
import { isRecord } from '@/lib/record';
import { ServerUnreachable } from '@/lib/session-outage';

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

const RETRY_FIRST_MS = 1000;
const RETRY_MAX_MS = 30_000;

export const sessionRetryDelay = (failures: number): number =>
  Math.min(RETRY_FIRST_MS * 2 ** failures, RETRY_MAX_MS);

// Keep trying while the server is unreachable: the session is likely fine.
const retrySession = (failures: number, thrown: Error): boolean =>
  thrown instanceof ServerUnreachable || failures < 1;

export function useSession(): UseQueryResult<Session | null> {
  return useQuery({
    queryKey: sessionQueryKey,
    queryFn: readSession,
    retry: retrySession,
    retryDelay: sessionRetryDelay,
  });
}
