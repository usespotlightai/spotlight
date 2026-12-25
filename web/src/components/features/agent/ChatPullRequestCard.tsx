import { StationMention } from '@/components/features/board/column/StationMention';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionLink } from '@/components/shared/DecisionLink';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import {
  type ChatPullRequest,
  pullRequestNameOf,
  pullRequestStatusOf,
  pullRequestTitleOf,
} from '@/lib/chat';
import { type MessageKey, t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { taskPath } from '@/lib/task';

const SENTENCES = {
  held: 'agent.chatPullRequestCard.state.held',
  line: 'agent.chatPullRequestCard.state.line',
  completed: 'agent.chatPullRequestCard.state.completed',
  gone: 'agent.chatPullRequestCard.state.gone',
} as const satisfies Record<ChatPullRequest['state'], MessageKey>;

const SENTENCES_WITH_STATION = {
  held: 'agent.chatPullRequestCard.stateAtStation.held',
  line: 'agent.chatPullRequestCard.stateAtStation.line',
  completed: 'agent.chatPullRequestCard.stateAtStation.completed',
  gone: 'agent.chatPullRequestCard.state.gone',
} as const satisfies Record<ChatPullRequest['state'], MessageKey>;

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
        <Translated
          message={
            nonEmpty(station)
              ? SENTENCES_WITH_STATION[pullRequest.state]
              : SENTENCES[pullRequest.state]
          }
          parts={{
            task: (
              <Mention href={pullRequest.url} title={title}>
                {title}
              </Mention>
            ),
            pr: <Mention>{pullRequestNameOf(pullRequest.url)}</Mention>,
            station: (
              <StationMention
                name={station ?? ''}
                position={pullRequest.stationPosition}
                count={pullRequest.stationCount}
                color={pullRequest.stationColor}
                line={pullRequest.lineName}
              />
            ),
          }}
        />
      </Sentence>

      {task && (
        <DecisionControls>
          <DecisionLink
            variant={pullRequest.state === 'held' ? 'ghost' : 'outline'}
            className={pullRequest.state === 'held' ? undefined : 'mr-auto'}
            to={taskPath(slug, teamId, pullRequest.taskId)}
          >
            {t('agent.chatPullRequestCard.openTask')}
          </DecisionLink>
          {pullRequest.state === 'held' && (
            <DecisionButton
              variant="default"
              disabled={pending}
              onClick={onHandToLine}
            >
              {t('agent.chatPullRequestCard.handToLine')}
            </DecisionButton>
          )}
        </DecisionControls>
      )}
    </DecisionCard>
  );
}
