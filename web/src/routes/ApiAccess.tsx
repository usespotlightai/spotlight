import { useReducer, useState } from 'react';
import { Navigate, useParams } from 'react-router';

import { OidcTrustsSection } from '@/components/features/oidc-trusts/OidcTrustsSection';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CreateTokenDialog } from '@/components/features/tokens/CreateTokenDialog';
import { RevokeTokenDialog } from '@/components/features/tokens/RevokeTokenDialog';
import { TokenCreated } from '@/components/features/tokens/TokenCreated';
import { TokenRow } from '@/components/features/tokens/TokenRow';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Button } from '@/components/ui/button';
import type { CreatedWorkspaceToken } from '@/hooks/api/useCreateWorkspaceToken';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { useWorkspaceTokens } from '@/hooks/api/useWorkspaceTokens';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { isAdmin } from '@/lib/role';
import { TOKEN_DIALOG_CLOSED, tokenDialog } from '@/lib/token-dialog-machine';
import { workspacePath } from '@/lib/workspace';

export function ApiAccess() {
  const { slug } = useParams();
  const { data: workspace } = useWorkspace(slug);
  const admin = workspace ? isAdmin(workspace.role) : false;
  const workspaceId = admin ? workspace?.id : undefined;
  const tokens = useWorkspaceTokens(workspaceId);
  const [dialog, dispatch] = useReducer(tokenDialog, TOKEN_DIALOG_CLOSED);
  const [created, setCreated] = useState<CreatedWorkspaceToken | null>(null);

  if (!nonEmpty(slug)) {
    return null;
  }

  if (workspace && !admin) {
    return <Navigate to={workspacePath(slug)} replace />;
  }

  return (
    <>
      <SettingsPage
        title={t('pages.apiAccess.apiAccess')}
        description={t('pages.apiAccess.workspaceTokensLetTerraformOr')}
      >
        {created && (
          <TokenCreated
            key={created.token}
            name={created.name}
            token={created.token}
            onDone={() => setCreated(null)}
          />
        )}

        <SettingsSection
          title={t('pages.apiAccess.workspaceTokens')}
          count={tokens.data?.length}
          action={
            <Button
              variant="outline"
              onClick={() => dispatch({ type: 'create' })}
              disabled={!nonEmpty(workspaceId)}
            >
              {t('pages.apiAccess.createToken')}
            </Button>
          }
        >
          {loading(tokens) && (
            <LoadingStatus label={t('pages.apiAccess.loadingTheTokens')}>
              <IconRowSkeleton nameWidth="w-20" aboutWidth="w-64" />
            </LoadingStatus>
          )}

          {failed(tokens) && (
            <CouldNotLoad
              what={t('pages.apiAccess.tokens')}
              retrying={tokens.isFetching}
              onRetry={() => void tokens.refetch()}
              className="px-4 py-6 text-center"
            />
          )}

          {tokens.data?.length === 0 && (
            <p className="px-4 py-4 text-muted-foreground text-sm">
              {t('pages.apiAccess.noWorkspaceTokensCreateOne')}
            </p>
          )}

          {tokens.data?.map((token) => (
            <TokenRow
              key={token.id}
              token={token}
              onRevoke={() => dispatch({ type: 'revoke', token })}
            />
          ))}
        </SettingsSection>

        <OidcTrustsSection slug={admin ? slug : undefined} />
      </SettingsPage>

      <CreateTokenDialog
        open={dialog.state === 'creating'}
        onOpenChange={(open) => !open && dispatch({ type: 'close' })}
        workspaceId={workspaceId}
        onCreated={setCreated}
      />

      <RevokeTokenDialog
        workspaceId={workspaceId}
        token={dialog.state === 'revoking' ? dialog.token : null}
        onClose={() => dispatch({ type: 'close' })}
      />
    </>
  );
}
