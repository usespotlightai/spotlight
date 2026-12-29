import { useState } from 'react';

import { RunComposer } from '@/components/features/runs/RunComposer';
import { useMessagesInFlight } from '@/hooks/api/useSendMessage';
import { useInboxWrites } from '@/hooks/useInboxWrites';
import { useMentions } from '@/hooks/useMentions';
import { t } from '@/lib/i18n';
import { mentionsAny } from '@/lib/mention';
import type { Run } from '@/lib/run';

type TaskReplyProps = {
  slug: string;
  teamId: string;
  taskId: string;
  run: Run;
};

/** Takes the answer to what a run asks, on the page of its task. */
export function TaskReply({ slug, teamId, taskId, run }: TaskReplyProps) {
  const mentions = useMentions({ slug, teamId });
  // A message that tags an agent answers nothing: the run keeps asking.
  const answers = (body: string) => !mentionsAny(body, mentions);
  // The state of the run that the person answered. It changes once the run has the answer.
  const [answered, setAnswered] = useState<string | null>(null);
  const inFlight = useMessagesInFlight([run.id]);
  const kept = useInboxWrites().some(
    (each) =>
      each.kind === 'run-message' &&
      each.runId === run.id &&
      answers(each.body),
  );
  const sending =
    kept ||
    (answered === run.updatedAt && inFlight.some(({ body }) => answers(body)));
  const words = sending ? t('runs.taskReply.sending') : null;

  return (
    <>
      <RunComposer
        slug={slug}
        teamId={teamId}
        runId={run.id}
        taskId={taskId}
        station={run.station?.name ?? t('runs.runFooter.unnamedStation')}
        stoppable={false}
        yourMessage="answer"
        heldBecause={() => words}
        onSent={(body) => {
          if (answers(body)) {
            setAnswered(run.updatedAt);
          }
        }}
      />
      <p role="status" className="px-2 text-muted-foreground text-sm">
        {words}
      </p>
    </>
  );
}
