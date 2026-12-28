import {
  useMutation,
  type UseMutationResult,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import { linkArtifactContent } from '@/lib/api';
import { t } from '@/lib/i18n';
import { send } from '@/lib/send';

type ArtifactVersionAddress = {
  readonly teamId: string;
  readonly artifactId: string;
  readonly version: number;
};

const linksOf = async (path: ArtifactVersionAddress, signal?: AbortSignal) => {
  const { data } = await linkArtifactContent({
    path,
    signal,
    throwOnError: true,
  });
  return data;
};

// Each address opens the file without a session, so it stays out of the stored
// cache. It expires, but what was opened with it stays on show: reading it anew
// would restart the page.
const OPENED_ONCE = {
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: 0,
  meta: { persist: false },
} as const;

/** The address that a frame or an image opens one version with. */
export function useArtifactAddress(
  address: ArtifactVersionAddress,
): UseQueryResult<string> {
  return useQuery({
    queryKey: ['artifact-content', address, 'address'],
    ...OPENED_ONCE,
    queryFn: async ({ signal }) => (await linksOf(address, signal)).url,
  });
}

/** The text of one version. */
export function useArtifactText(
  address: ArtifactVersionAddress,
): UseQueryResult<string> {
  return useQuery({
    queryKey: ['artifact-content', address, 'text'],
    ...OPENED_ONCE,
    queryFn: async ({ signal }) => {
      const { url } = await linksOf(address, signal);
      const answer = await send(url, { signal, credentials: 'omit' });

      if (!answer.ok) {
        throw new Error(t('common.error.requestFailed'));
      }

      return answer.text();
    },
  });
}

/** Downloads one version, with an address made for this download. */
export function useDownloadArtifact(): UseMutationResult<
  void,
  Error,
  ArtifactVersionAddress
> {
  return useMutation({
    mutationFn: async (address: ArtifactVersionAddress) => {
      const { downloadUrl } = await linksOf(address);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = '';
      link.click();
    },
  });
}
