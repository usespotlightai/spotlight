import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import type { InboxConnectionResponseDto } from '@/lib/api';
import type { ApprovalStatus } from '@/lib/approval-status';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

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
  const pending = status === 'pending' || status === 'working';
  const messages = MESSAGES[pending ? 'pending' : status];

  if (pending && nonEmpty(connection.newHost)) {
    // The host can be gone again by now, so this says only what happened.
    const host = <Mention>{connection.newHost}</Mention>;

    return (
      <Sentence>
        <Translated
          message={
            theirs
              ? 'inbox.connectionSentence.newHostIfYouConnect'
              : 'inbox.connectionSentence.newHostWaitsForPerson'
          }
          parts={{ integration, host, person }}
        />
      </Sentence>
    );
  }

  return (
    <Sentence>
      <Translated
        message={theirs ? messages.theirs : messages.others}
        parts={{ integration, person }}
      />
    </Sentence>
  );
}
