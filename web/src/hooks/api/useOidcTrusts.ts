import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  listWorkspaceOidcTrusts,
  type OidcTrustSummaryResponseDto,
} from '@/lib/api';
import { required } from '@/lib/required';

export const oidcTrustKeys = {
  forWorkspace: (slug?: string) => ['oidc-trusts', slug ?? null] as const,
};

export const readOidcTrusts = async (
  slug: string | undefined,
  signal?: AbortSignal,
): Promise<OidcTrustSummaryResponseDto[]> => {
  const { data } = await listWorkspaceOidcTrusts({
    path: { slug: required(slug) },
    signal,
    throwOnError: true,
  });
  return data;
};

export function useOidcTrusts(
  slug: string | undefined,
): UseQueryResult<OidcTrustSummaryResponseDto[]> {
  return useQuery({
    queryKey: oidcTrustKeys.forWorkspace(slug),
    enabled: Boolean(slug),
    queryFn: () => readOidcTrusts(slug),
  });
}
