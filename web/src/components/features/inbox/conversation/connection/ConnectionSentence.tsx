import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import type { InboxConnectionResponseDto } from '@/lib/api';
import type { ApprovalStatus } from '@/lib/approval-status';

type ConnectionSentenceProps = {
  connection: InboxConnectionResponseDto;
  status: ApprovalStatus;
  theirs: boolean;
};

export function ConnectionSentence({
  connection,
  status,
  theirs,
}: ConnectionSentenceProps) {
  const integration = <Mention>{connection.integrationName}</Mention>;
  const person = (
    <Mention>
      {connection.personName || 'the person who started this task'}
    </Mention>
  );

  if (status === 'approved') {
    return (
      <Sentence>
        {theirs ? 'You' : person} connected {integration}. The run carried on.
      </Sentence>
    );
  }

  if (status === 'dismissed') {
    return (
      <Sentence>
        The run asked {theirs ? 'you' : person} to connect {integration}.
      </Sentence>
    );
  }

  return theirs ? (
    <Sentence>
      If you connect your {integration} account, the run carries on.
    </Sentence>
  ) : (
    <Sentence>
      The run is waiting for {person} to connect {integration}.
    </Sentence>
  );
}
