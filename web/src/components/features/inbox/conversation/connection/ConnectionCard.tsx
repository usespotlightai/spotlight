import { useState } from 'react';
import { useLocation } from 'react-router';

import { ConnectionSentence } from '@/components/features/inbox/conversation/connection/ConnectionSentence';
import { ConnectDialog } from '@/components/shared/ConnectDialog';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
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

  if (outdated) {
    return NO_LONGER_APPLIES;
  }

  return nonEmpty(connection.newHost)
    ? t('inbox.connectionCard.connectNameAgain', { name })
    : t('inbox.connectionCard.connectName', { name });
};

export function ConnectionCard({
  connection,
  teamId,
  viewer,
  outdated = false,
}: ConnectionCardProps) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const theirs = viewer === connection.personId;
  const status = statusOf(connection, outdated);
  const again = nonEmpty(connection.newHost);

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
          <DecisionButton variant="default" onClick={() => setOpen(true)}>
            {again
              ? t('inbox.connectionCard.connectAgain')
              : t('inbox.connectionCard.connect')}
          </DecisionButton>
          <ConnectDialog
            teamId={teamId}
            integration={connection.integration}
            name={connection.integrationName}
            actsAs="requester"
            again={again}
            returnTo={pathname}
            open={open}
            onOpenChange={setOpen}
          />
        </DecisionControls>
      )}
    </DecisionCard>
  );
}
