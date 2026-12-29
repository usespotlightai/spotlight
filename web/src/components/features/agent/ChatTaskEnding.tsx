import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import {
  type ChatTaskEnding as TaskEnding,
  pullRequestNameOf,
} from '@/lib/chat';
import type { MessageKey } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { taskPath } from '@/lib/task';

const sentenceOf = (ending: TaskEnding): MessageKey => {
  if (ending.state === 'deleted') {
    return ending.by
      ? 'agent.chatTaskEnding.cancelled'
      : 'agent.chatTaskEnding.deleted';
  }
  if (ending.state === 'failed') {
    return nonEmpty(ending.station)
      ? 'agent.chatTaskEnding.failedAtStation'
      : 'agent.chatTaskEnding.failed';
  }

  return ending.pullRequests.length > 0
    ? 'agent.chatTaskEnding.completedInPullRequest'
    : 'agent.chatTaskEnding.completed';
};

type ChatTaskEndingProps = {
  slug: string;
  teamId: string;
  ending: TaskEnding;
};

export function ChatTaskEnding({ slug, teamId, ending }: ChatTaskEndingProps) {
  return (
    <Sentence>
      <Translated
        message={sentenceOf(ending)}
        values={{ person: ending.by?.name ?? '' }}
        parts={{
          task:
            ending.state === 'deleted' ? (
              <Mention>{ending.title}</Mention>
            ) : (
              <Mention to={taskPath(slug, teamId, ending.taskId)}>
                {ending.title}
              </Mention>
            ),
          pr: (
            <span>
              {ending.pullRequests.map((url, place) => (
                <span key={url}>
                  {place > 0 && ' '}
                  <Mention href={url}>{pullRequestNameOf(url)}</Mention>
                </span>
              ))}
            </span>
          ),
          station: <Mention>{ending.station}</Mention>,
        }}
      />
    </Sentence>
  );
}
