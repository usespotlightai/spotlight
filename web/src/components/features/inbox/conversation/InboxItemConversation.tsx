import { useSearchParams } from 'react-router';

import { TaskPullRequestPills } from '@/components/features/board/task/TaskPullRequestPills';
import { CloseTaskSuggestion } from '@/components/features/inbox/conversation/CloseTaskSuggestion';
import { Conversation } from '@/components/features/inbox/conversation/Conversation';
import { InboxItemBriefing } from '@/components/features/inbox/conversation/InboxItemBriefing';
import { InboxItemFooter } from '@/components/features/inbox/conversation/InboxItemFooter';
import { FailureCount } from '@/components/features/inbox/FailureCount';
import { useDockedMemories } from '@/components/features/inbox/memories/useDockedMemories';
import { InboxTaskParts } from '@/components/features/inbox/parts/InboxTaskParts';
import { useDockedTaskProposals } from '@/components/features/inbox/proposals/useDockedTaskProposals';
import { RunActivity } from '@/components/features/runs/RunActivity';
import { RunSidePanel } from '@/components/features/runs/RunSidePanel';
import { SandboxServerPills } from '@/components/features/sandbox/SandboxServerPills';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import {
  type BreadcrumbSegment,
  Breadcrumbs,
} from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { useAnswerInboxItem } from '@/hooks/api/useAnswerInboxItem';
import { useTaskPullRequests } from '@/hooks/api/useTaskPullRequests';
import { useTaskServers } from '@/hooks/api/useTaskServers';
import { useClosableTask } from '@/hooks/useClosableTask';
import { useInboxWrites } from '@/hooks/useInboxWrites';
import { useMe } from '@/hooks/useMe';
import { useRunProgress } from '@/hooks/useRunProgress';
import { t } from '@/lib/i18n';
import {
  conversationClosed,
  type InboxItemView,
  proposingRunsOf,
  rememberingRunsOf,
  type RunJournal,
  shownAt,
  workedOn,
} from '@/lib/inbox';
import {
  carriesItsOwn,
  promptOf,
  stationOf,
  suggestsClosing,
} from '@/lib/inbox-item';
import { nonEmpty } from '@/lib/non-empty';
import { shownProgress } from '@/lib/run';
import { lastSeenIn, withAnswersInFlight } from '@/lib/run-notes';

const CLOSE_TASK = 'close-task';

type InboxItemConversationProps = {
  slug: string;
  item: InboxItemView;
  conversationId: string;
  worked: readonly RunJournal[];
  openAt?: number | null;
  openPartAt?: string | null;
  trail: readonly BreadcrumbSegment[];
};

export function InboxItemConversation({
  slug,
  item,
  conversationId,
  worked,
  openAt = null,
  openPartAt = null,
  trail,
}: InboxItemConversationProps) {
  const [params] = useSearchParams();
  const resolved = item.resolved || conversationClosed(item, conversationId);
  const conversation = { ...item, resolved };
  const answers = useInboxWrites().flatMap((each) =>
    each.kind === 'answer' && each.itemId === conversationId
      ? [{ ...each, answers: true }]
      : [],
  );
  const { notes } = withAnswersInFlight(item, answers, useMe());
  const answer = useAnswerInboxItem();
  const ownsItsBriefing = carriesItsOwn(item);
  const reported = useRunProgress(item.runId, item.progress);
  const progress = shownProgress(reported, item.runId, worked);
  const closable = useClosableTask(item.teamId, item.taskId);
  const { data: pullRequests = [] } = useTaskPullRequests(
    item.teamId,
    item.taskId,
  );
  const { data: servers = [] } = useTaskServers(item.teamId, item.taskId);
  const closing =
    suggestsClosing(conversation) && closable
      ? {
          id: CLOSE_TASK,
          kind: t('inbox.inboxItemConversation.suggestion'),
          label: t('inbox.inboxItemConversation.closeTheTask'),
          groupId: 'suggestions',
          group: t('inbox.inboxItemConversation.suggestions'),
          content: (
            <CloseTaskSuggestion
              slug={slug}
              teamId={item.teamId}
              station={item.station}
              closable={closable}
            />
          ),
        }
      : null;

  const proposals = useDockedTaskProposals({
    slug,
    teamId: item.teamId,
    taskId: item.taskId,
    runIds: proposingRunsOf(item),
  });
  const memories = useDockedMemories({
    slug,
    teamId: item.teamId,
    taskId: item.taskId,
    runIds: rememberingRunsOf(item),
    runTitle: item.title,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title={<Breadcrumbs segments={trail} />}
        heading={false}
        trailing={<FailureCount failure={item.failure} />}
      />

      <RunSidePanel>
        <Conversation
          item={{
            id: conversationId,
            taskId: item.taskId,
            teamId: item.teamId,
            about: ownsItsBriefing
              ? { title: item.title, description: item.description }
              : undefined,
            createdAt: item.createdAt,
            station: stationOf(item),
            progress,
            waiting: item.waiting,
            resolved,
            notes,
            folded: item.folded,
          }}
          worked={worked}
          deciding={{
            pending: answer.isPending,
            onDecide: ({ approve, ask, body, inputs }) =>
              answer.mutate({
                slug,
                itemId: conversationId,
                body,
                attachments: [],
                approve,
                ask,
                inputs,
              }),
          }}
          docked={[
            ...(closing ? [closing] : []),
            ...proposals.docked,
            ...memories,
          ]}
          pills={
            (pullRequests.length > 0 || servers.length > 0) && (
              <>
                <TaskPullRequestPills pullRequests={pullRequests} />
                <SandboxServerPills taskId={item.taskId} servers={servers} />
              </>
            )
          }
          suggestion={
            closing ? (
              <div className="mt-3">
                <Dockable id={closing.id}>{closing.content}</Dockable>
              </div>
            ) : undefined
          }
          openAt={shownAt(item.notes, params.get('run')) ?? openAt}
          closing={
            <InboxTaskParts
              slug={slug}
              item={item}
              openAt={openAt === null ? openPartAt : null}
              waits={proposals.waits}
            />
          }
          prompt={promptOf(item)}
          live={
            nonEmpty(item.runId) && progress ? (
              <RunActivity
                runId={item.runId}
                journals={workedOn(worked, item.notes, item.runId)}
                progress={progress}
                station={stationOf(item)}
                waiting={item.waiting}
              />
            ) : undefined
          }
          briefing={
            ownsItsBriefing ? undefined : <InboxItemBriefing item={item} />
          }
          footer={
            ownsItsBriefing ? null : (
              <InboxItemFooter
                slug={slug}
                item={conversation}
                lastSeen={lastSeenIn(item)}
                conversationId={conversationId}
                progress={reported}
              />
            )
          }
        />
      </RunSidePanel>
    </div>
  );
}
