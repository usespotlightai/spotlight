import { useLocation } from 'react-router';

import { ConnectionSentence } from '@/components/features/inbox/conversation/connection/ConnectionSentence';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { useConnectIntegration } from '@/hooks/api/useConnectIntegration';
import type { InboxConnectionResponseDto } from '@/lib/api';
import { type ApprovalStatus, NO_LONGER_APPLIES } from '@/lib/approval-status';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type ConnectionCardProps = {
  connection: InboxConnectionResponseDto;
  teamId: string | undefined;
  viewer: string | null;
  outdated?: boolean;
};

const statusOf = (
  connection: InboxConnectionResponseDto,
  outdated: boolean,
): ApprovalStatus => {
  if (connection.met) {
    return 'approved';
  }

  return outdated ? 'dismissed' : 'pending';
};

const titleOf = (
  connection: InboxConnectionResponseDto,
  outdated: boolean,
): string => {
  const name = connection.integrationName;

  if (connection.met) {
    return t('inbox.connectionCard.connectedName', { name });
  }

  return outdated
    ? NO_LONGER_APPLIES
    : t('inbox.connectionCard.connectName', { name });
};

export function ConnectionCard({
  connection,
  teamId,
  viewer,
  outdated = false,
}: ConnectionCardProps) {
  const { pathname } = useLocation();
  const connect = useConnectIntegration(teamId);
  const theirs = viewer === connection.personId;
  const status = statusOf(connection, outdated);

  return (
    <DecisionCard
      aria-label={t('inbox.connectionCard.connectIntegrationName', {
        integrationName: connection.integrationName,
      })}
      className={status === 'dismissed' ? 'opacity-70' : undefined}
    >
      <DecisionHeader
        title={
          <DecisionTitle status={status}>
            {titleOf(connection, outdated)}
          </DecisionTitle>
        }
      />

      <ConnectionSentence
        connection={connection}
        status={status}
        theirs={theirs}
      />

      {status === 'pending' && theirs && nonEmpty(teamId) && (
        <DecisionControls>
          <DecisionButton
            variant="default"
            disabled={connect.isPending}
            onClick={() =>
              connect.mutate({
                integration: connection.integration,
                actsAs: 'requester',
                returnTo: pathname,
              })
            }
          >
            {connect.isPending
              ? t('inbox.connectionCard.opening')
              : t('inbox.connectionCard.connect')}
          </DecisionButton>
        </DecisionControls>
      )}
    </DecisionCard>
  );
}
