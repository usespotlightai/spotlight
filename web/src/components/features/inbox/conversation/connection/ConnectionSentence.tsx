import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import type { InboxConnectionResponseDto } from '@/lib/api';
import type { ApprovalStatus } from '@/lib/approval-status';
import { t } from '@/lib/i18n';

type ConnectionSentenceProps = {
  connection: InboxConnectionResponseDto;
  status: ApprovalStatus;
  theirs: boolean;
};

const MESSAGES = {
  approved: {
    theirs: 'inbox.connectionSentence.youConnected',
    others: 'inbox.connectionSentence.personConnected',
  },
  dismissed: {
    theirs: 'inbox.connectionSentence.askedYou',
    others: 'inbox.connectionSentence.askedPerson',
  },
  pending: {
    theirs: 'inbox.connectionSentence.ifYouConnect',
    others: 'inbox.connectionSentence.waitsForPerson',
  },
} as const;

export function ConnectionSentence({
  connection,
  status,
  theirs,
}: ConnectionSentenceProps) {
  const integration = <Mention>{connection.integrationName}</Mention>;
  const person = (
    <Mention>
      {connection.personName || t('inbox.connectionSentence.whoStartedTheTask')}
    </Mention>
  );
  const messages = MESSAGES[status === 'working' ? 'pending' : status];

  return (
    <Sentence>
      <Translated
        message={theirs ? messages.theirs : messages.others}
        parts={{ integration, person }}
      />
    </Sentence>
  );
}
