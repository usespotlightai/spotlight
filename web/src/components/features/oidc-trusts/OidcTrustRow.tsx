import { RowValue } from '@/components/features/settings/RowValue';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { nonEmpty } from '@/lib/non-empty';
import { describeIssued, type OidcTrust, trustNote } from '@/lib/oidc-trust';

type OidcTrustRowProps = {
  trust: OidcTrust;
};

export function OidcTrustRow({ trust }: OidcTrustRowProps) {
  return (
    <div data-slot="oidc-trust-row">
      <SettingsRow
        label={trust.key}
        stack
        description={
          trust.description && (
            <WithTooltip tooltip={trust.description}>
              <span className="line-clamp-1 break-words pointer-coarse:line-clamp-none @max-md/pane:pointer-fine:line-clamp-3">
                {trust.description}
              </span>
            </WithTooltip>
          )
        }
      >
        <RowValue>
          <WithTooltip tooltip={trustNote(trust)}>
            <span>
              {nonEmpty(trust.lastIssuedAt) ? (
                <time dateTime={trust.lastIssuedAt}>
                  {describeIssued(trust.lastIssuedAt)}
                </time>
              ) : (
                describeIssued(null)
              )}
            </span>
          </WithTooltip>
        </RowValue>
      </SettingsRow>
    </div>
  );
}
