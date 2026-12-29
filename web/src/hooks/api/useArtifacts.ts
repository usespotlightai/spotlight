import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  type ArtifactResponseDto,
  listArtifacts,
  readArtifact,
} from '@/lib/api';
import { notFound } from '@/lib/error';
import { useLivePoll } from '@/lib/live';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

const POLL_MS = 10_000;

export type ArtifactsOf =
  | { readonly agent: string }
  | { readonly chat: string };

export const artifactKeys = {
  all: ['artifacts'] as const,
  of: (teamId: string | undefined, from: ArtifactsOf) =>
    ['artifacts', teamId ?? null, from] as const,
  one: (artifactId: string) => ['artifacts', 'one', artifactId] as const,
};

/** The artifacts of an agent or of a chat that the caller can open, newest first. */
export function useArtifacts(
  teamId: string | undefined,
  from: ArtifactsOf,
): UseQueryResult<ArtifactResponseDto[]> {
  const pollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: artifactKeys.of(teamId, from),
    enabled: nonEmpty(teamId),
    refetchInterval: pollMs,
    queryFn: async ({ signal }) => {
      const { data } = await listArtifacts({
        path: { teamId: required(teamId) },
        query: from,
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}

/** One artifact, or null where there is none that the caller can open. */
export function useArtifact(
  teamId: string,
  artifactId: string,
  known?: ArtifactResponseDto,
): UseQueryResult<ArtifactResponseDto | null> {
  return useQuery({
    queryKey: artifactKeys.one(artifactId),
    placeholderData: known,
    queryFn: async ({ signal }) => {
      try {
        const { data } = await readArtifact({
          path: { teamId, artifactId },
          signal,
          throwOnError: true,
        });
        return data;
      } catch (thrown) {
        if (notFound(thrown)) {
          return null;
        }
        throw thrown;
      }
    },
  });
}
