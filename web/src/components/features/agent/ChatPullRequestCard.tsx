import { StationMention } from '@/components/features/board/column/StationMention';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionLink } from '@/components/shared/DecisionLink';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { ButtonLink } from '@/components/ui/button-link';
import {
  type ChatPullRequest,
  pullRequestNameOf,
  pullRequestStatusOf,
  pullRequestTitleOf,
} from '@/lib/chat';
import { nonEmpty } from '@/lib/non-empty';
import { taskPath } from '@/lib/task';

const LEADS: Record<ChatPullRequest['state'], string> = {
  held: 'Hand',
  line: 'Handed',
  completed: 'Completed',
  gone: 'Deleted the task for',
};

type ChatPullRequestCardProps = {
  slug: string;
  teamId: string;
  title: string;
  pullRequest: ChatPullRequest;
  pending: boolean;
  onHandToLine: () => void;
};

export function ChatPullRequestCard({
  slug,
  teamId,
  title,
  pullRequest,
  pending,
  onHandToLine,
}: ChatPullRequestCardProps) {
  const station = pullRequest.stationName;
  const task = pullRequest.state !== 'gone';

  return (
    <DecisionCard
      data-slot="chat-pull-request"
      className={pullRequest.state === 'gone' ? 'opacity-70' : undefined}
    >
      <DecisionHeader
        title={
          <DecisionTitle status={pullRequestStatusOf(pullRequest.state)}>
            {pullRequestTitleOf(pullRequest)}
          </DecisionTitle>
        }
      />

      <Sentence>
        {LEADS[pullRequest.state]}{' '}
        <Mention href={pullRequest.url} title={title}>
          {title}
        </Mention>{' '}
        in <Mention>{pullRequestNameOf(pullRequest.url)}</Mention>
        {task && nonEmpty(station) && (
          <>
            {pullRequest.state === 'completed' ? ' at ' : ' to the line at '}
            <StationMention
              name={station}
              position={pullRequest.stationPosition}
              count={pullRequest.stationCount}
              color={pullRequest.stationColor}
              line={pullRequest.lineName}
            />
          </>
        )}
        .
      </Sentence>

      {task && (
        <DecisionControls>
          {pullRequest.state === 'held' ? (
            <DecisionLink to={taskPath(slug, teamId, pullRequest.taskId)}>
              Open task
            </DecisionLink>
          ) : (
            <ButtonLink
              variant="outline"
              className="mr-auto min-w-18"
              to={taskPath(slug, teamId, pullRequest.taskId)}
            >
              Open task
            </ButtonLink>
          )}
          {pullRequest.state === 'held' && (
            <DecisionButton
              variant="default"
              disabled={pending}
              onClick={onHandToLine}
            >
              Hand to the line
            </DecisionButton>
          )}
        </DecisionControls>
      )}
    </DecisionCard>
  );
}
