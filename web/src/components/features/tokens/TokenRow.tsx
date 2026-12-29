import { RowValue } from '@/components/features/settings/RowValue';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { TokenActions } from '@/components/features/tokens/TokenActions';
import { WithTooltip } from '@/components/shared/WithTooltip';
import {
  describeCreated,
  describeExpiry,
  describeScopes,
  type WorkspaceToken,
} from '@/lib/token';

type TokenRowProps = {
  token: WorkspaceToken;
  onRevoke: () => void;
};

export function TokenRow({ token, onRevoke }: TokenRowProps) {
  return (
    <div data-slot="token-row">
      <SettingsRow
        label={token.name}
        stack
        description={describeScopes(token.scopes)}
        actions={<TokenActions name={token.name} onRevoke={onRevoke} />}
      >
        <RowValue>
          <WithTooltip tooltip={describeCreated(token.issuedAt)}>
            <span>{describeExpiry(token.expiresAt)}</span>
          </WithTooltip>
        </RowValue>
      </SettingsRow>
    </div>
  );
}
