import { useState } from 'react';
import { useParams } from 'react-router';

import { SecretRow } from '@/components/features/secrets/SecretRow';
import { SetSecretValueDialog } from '@/components/features/secrets/SetSecretValueDialog';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { TerraformResourceLink } from '@/components/shared/TerraformResourceLink';
import { Translated } from '@/components/shared/Translated';
import { useWorkspaceSecrets } from '@/hooks/api/useWorkspaceSecrets';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import type { WorkspaceSecret } from '@/lib/secret';

export function Secrets() {
  const { slug } = useParams();
  const secrets = useWorkspaceSecrets(slug);
  const [setting, setSetting] = useState<WorkspaceSecret | null>(null);

  if (!nonEmpty(slug)) {
    return null;
  }

  return (
    <>
      <SettingsPage
        title={t('pages.secrets.secrets')}
        description={t('pages.secrets.egressSendsEachSecretTo')}
      >
        <SettingsSection
          title={t('pages.secrets.secrets')}
          count={secrets.data?.length}
          listLabel={t('pages.secrets.secrets')}
        >
          {loading(secrets) && (
            <li>
              <LoadingStatus label={t('pages.secrets.loadingTheSecrets')}>
                <IconRowSkeleton
                  nameWidth="w-36"
                  aboutWidth="w-28"
                  trailingWidth="w-24"
                />
              </LoadingStatus>
            </li>
          )}

          {failed(secrets) && (
            <li>
              <CouldNotLoad
                what={t('pages.secrets.secrets')}
                retrying={secrets.isFetching}
                onRetry={() => void secrets.refetch()}
                className="px-4 py-6 text-center"
              />
            </li>
          )}

          {secrets.data?.length === 0 && (
            <li className="px-4 py-4 text-muted-foreground text-sm">
              <Translated
                message="pages.secrets.noSecrets"
                parts={{
                  resource: <TerraformResourceLink resource="secret" />,
                }}
              />
            </li>
          )}

          {secrets.data?.map((secret) => (
            <SecretRow
              key={secret.name}
              slug={slug}
              secret={secret}
              onSetValue={() => setSetting(secret)}
            />
          ))}
        </SettingsSection>
      </SettingsPage>

      <SetSecretValueDialog
        slug={slug}
        secret={setting}
        onClose={() => setSetting(null)}
      />
    </>
  );
}
