import { useState } from 'react';

import { RunComposer } from '@/components/features/runs/RunComposer';
import { useMessagesInFlight } from '@/hooks/api/useSendMessage';
import { useInboxWrites } from '@/hooks/useInboxWrites';
import { t } from '@/lib/i18n';
import type { Run } from '@/lib/run';

type TaskReplyProps = {
  slug: string;
  teamId: string;
  taskId: string;
  run: Run;
};

/** Takes the answer to what a run asks, on the page of its task. */
export function TaskReply({ slug, teamId, taskId, run }: TaskReplyProps) {
  // The state of the run that the person answered. The run asks something new once this changes.
  const [answered, setAnswered] = useState<string | null>(null);
  const inFlight = useMessagesInFlight([run.id]);
  const kept = useInboxWrites().some(
    (each) => each.kind === 'run-message' && each.runId === run.id,
  );
  const sending = kept || (answered === run.updatedAt && inFlight.length > 0);

  return (
    <>
      {sending && (
        <p role="status" className="px-2 text-muted-foreground text-sm">
          {t('runs.taskReply.sending')}
        </p>
      )}
      {/* Stays, so that a reply that fails comes back to it. */}
      <div hidden={sending}>
        <RunComposer
          slug={slug}
          teamId={teamId}
          runId={run.id}
          taskId={taskId}
          station={run.station?.name ?? t('runs.runFooter.unnamedStation')}
          stoppable={false}
          yourMessage="answer"
          onSent={() => setAnswered(run.updatedAt)}
        />
      </div>
    </>
  );
}
