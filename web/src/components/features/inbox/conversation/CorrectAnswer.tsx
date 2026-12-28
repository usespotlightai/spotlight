import { useState } from 'react';
import { useParams } from 'react-router';

import { ChatInput } from '@/components/shared/chat-input/ChatInput';
import { Button } from '@/components/ui/button';
import { useCorrectAnswer } from '@/hooks/api/useCorrectAnswer';
import { useTask } from '@/hooks/api/useTasks';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type CorrectAnswerProps = {
  teamId: string;
  taskId: string;
  /** The agent that answered. */
  name: string;
};

export function CorrectAnswer({ teamId, taskId, name }: CorrectAnswerProps) {
  const { slug } = useParams();
  const { data: workspace } = useWorkspace(slug);
  const { data: task } = useTask(teamId, taskId);
  const correct = useCorrectAnswer();
  const [writing, setWriting] = useState(false);
  const onTeam = workspace?.teams.some((team) => team.id === teamId) ?? false;

  if (!nonEmpty(slug) || !onTeam || !task || task.finished) {
    return null;
  }

  if (!writing) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-1 self-start"
        onClick={() => setWriting(true)}
      >
        {t('inbox.correctAnswer.correct')}
      </Button>
    );
  }

  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      <ChatInput
        slug={slug}
        label={t('inbox.correctAnswer.label', { name })}
        placeholder={t('inbox.correctAnswer.placeholder')}
        pending={correct.isPending}
        inline
        settings={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              correct.reset();
              setWriting(false);
            }}
          >
            {t('common.action.cancel')}
          </Button>
        }
        onSend={({ body, attachments }, restore) =>
          correct.mutate(
            { teamId, taskId, body, attachments },
            { onSuccess: () => setWriting(false), onError: restore },
          )
        }
      />

      {correct.error && (
        <p role="alert" className="px-3 text-destructive text-sm">
          {correct.error.message}
        </p>
      )}
    </div>
  );
}
