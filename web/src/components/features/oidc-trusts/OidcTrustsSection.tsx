import { OidcTrustRow } from '@/components/features/oidc-trusts/OidcTrustRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { useOidcTrusts } from '@/hooks/api/useOidcTrusts';
import { t } from '@/lib/i18n';
import { failed, loading } from '@/lib/query';

type OidcTrustsSectionProps = {
  slug: string | undefined;
};

export function OidcTrustsSection({ slug }: OidcTrustsSectionProps) {
  const trusts = useOidcTrusts(slug);

  return (
    <SettingsSection
      title={t('oidcTrusts.oidcTrustsSection.title')}
      description={t('oidcTrusts.oidcTrustsSection.hint')}
    >
      {loading(trusts) && (
        <LoadingStatus label={t('oidcTrusts.oidcTrustsSection.loading')}>
          <IconRowSkeleton
            icon={false}
            nameWidth="w-24"
            aboutWidth="w-72"
            trailingWidth="w-20"
          />
        </LoadingStatus>
      )}

      {failed(trusts) && (
        <CouldNotLoad
          what={t('oidcTrusts.oidcTrustsSection.loadErrorSubject')}
          retrying={trusts.isFetching}
          onRetry={() => void trusts.refetch()}
          className="px-4 py-6 text-center"
        />
      )}

      {trusts.data?.length === 0 && (
        <p className="px-4 py-4 text-muted-foreground text-sm">
          {t('oidcTrusts.oidcTrustsSection.empty')}
        </p>
      )}

      {trusts.data?.map((trust) => (
        <OidcTrustRow key={trust.id} trust={trust} />
      ))}
    </SettingsSection>
  );
}
