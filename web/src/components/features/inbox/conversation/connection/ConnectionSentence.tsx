import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import type { InboxConnectionResponseDto } from '@/lib/api';
import type { ApprovalStatus } from '@/lib/approval-status';
import { nonEmpty } from '@/lib/non-empty';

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

  if (nonEmpty(connection.newHost)) {
    // The host can be gone again by now, so this says only what happened.
    const host = <Mention>{connection.newHost}</Mention>;

    return (
      <Sentence>
        A change to {integration} added {host}.{' '}
        {theirs ? (
          <>If you connect again, the run carries on.</>
        ) : (
          <>The run is waiting for {person} to connect again.</>
        )}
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
