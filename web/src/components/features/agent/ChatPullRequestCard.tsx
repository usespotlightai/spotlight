import { Hand } from 'lucide-react';

import { StationMention } from '@/components/features/board/column/StationMention';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import {
  type ChatPullRequest,
  pullRequestNameOf,
  pullRequestStationOf,
  pullRequestStatusOf,
  pullRequestTitleOf,
} from '@/lib/chat';
import { nonEmpty } from '@/lib/non-empty';
import { taskPath } from '@/lib/task';

const LEADS: Record<ChatPullRequest['state'], string> = {
  held: 'Hand',
  line: 'Handed',
  completed: 'Pull request',
  gone: 'Pull request',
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
  const station = pullRequestStationOf(pullRequest);
  const task = pullRequest.state !== 'gone';

  return (
    <DecisionCard data-slot="chat-pull-request" className="gap-0">
      <DecisionHeader
        title={
          pullRequest.state === 'held' ? (
            <DecisionTitle icon={Hand}>
              {pullRequestTitleOf(pullRequest)}
            </DecisionTitle>
          ) : (
            <DecisionTitle status={pullRequestStatusOf(pullRequest.state)}>
              {pullRequestTitleOf(pullRequest)}
            </DecisionTitle>
          )
        }
      />

      <div className="flex flex-col gap-3">
        <Sentence>
          {LEADS[pullRequest.state]}{' '}
          <Mention href={pullRequest.url} title={title}>
            {title}
            <span className="ml-1.5 font-normal text-muted-foreground">
              {pullRequestNameOf(pullRequest.url)}
            </span>
          </Mention>
          {task && nonEmpty(station) && (
            <>
              {pullRequest.state === 'completed'
                ? ' from '
                : ' to the line at '}
              <StationMention
                name={station}
                position={pullRequest.stationPosition}
                count={pullRequest.stationCount}
                color={pullRequest.stationColor}
              />
            </>
          )}
          .
        </Sentence>

        {task && (
          <DecisionControls>
            <TrailLink
              to={taskPath(slug, teamId, pullRequest.taskId)}
              className="flex h-7 items-center rounded-sm px-2 text-sm font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-9"
            >
              Open task
            </TrailLink>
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
      </div>
    </DecisionCard>
  );
}
