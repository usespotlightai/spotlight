import { StationMention } from '@/components/features/board/column/StationMention';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { Listing } from '@/components/shared/Listing';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import type { Attachment } from '@/lib/attachment';
import type { Proposal } from '@/lib/chat';
import { type MessageKey, t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { taskPath } from '@/lib/task';

type ProposedTaskFactsProps = {
  slug: string;
  teamId: string;
  proposal: Proposal;
  blockerTitles?: readonly string[];
  attachments: readonly Attachment[];
  titleId: string;
};

const STARTS = {
  open: 'agent.proposedTaskFacts.starts',
  dismissed: 'agent.proposedTaskFacts.wouldStart',
  replaced: 'agent.proposedTaskFacts.wouldStart',
  accepted: 'agent.proposedTaskFacts.starts',
  created: 'agent.proposedTaskFacts.started',
} as const satisfies Record<Proposal['state'], MessageKey>;

const STARTS_AT_DELETED_STATION = {
  open: 'agent.proposedTaskFacts.startsAtDeletedStation',
  dismissed: 'agent.proposedTaskFacts.wouldStartAtDeletedStation',
  replaced: 'agent.proposedTaskFacts.wouldStartAtDeletedStation',
  accepted: 'agent.proposedTaskFacts.startsAtDeletedStation',
  created: 'agent.proposedTaskFacts.startedAtDeletedStation',
} as const satisfies Record<Proposal['state'], MessageKey>;

export function ProposedTaskFacts({
  slug,
  teamId,
  proposal,
  blockerTitles = [],
  attachments,
  titleId,
}: ProposedTaskFactsProps) {
  const station = proposal.stationName;
  const made = proposal.state === 'accepted' || proposal.state === 'created';
  const start = (
    <Translated
      message={
        nonEmpty(station)
          ? STARTS[proposal.state]
          : STARTS_AT_DELETED_STATION[proposal.state]
      }
      parts={{
        task: (
          <Mention
            id={titleId}
            title={proposal.title}
            focusNext={nonEmpty(proposal.taskId)}
            to={
              nonEmpty(proposal.taskId)
                ? taskPath(slug, teamId, proposal.taskId)
                : undefined
            }
          >
            {proposal.title}
          </Mention>
        ),
        station: (
          <StationMention
            name={station ?? ''}
            position={proposal.stationPosition}
            count={proposal.stationCount}
            color={proposal.stationColor}
            line={proposal.lineName}
          />
        ),
      }}
    />
  );

  return (
    <div className="flex flex-col gap-2">
      <Sentence>
        <Translated
          message={
            blockerTitles.length > 0
              ? 'agent.proposedTaskFacts.sentenceAfterTasks'
              : 'agent.proposedTaskFacts.sentence'
          }
          parts={{
            start,
            tasks: (
              <Listing
                items={blockerTitles.map((title) => ({
                  key: title,
                  node: <Mention title={title}>{title}</Mention>,
                }))}
              />
            ),
          }}
        />
      </Sentence>

      {!made && nonEmpty(proposal.description) && (
        <MarkdownEditor
          key={proposal.description}
          readOnly
          initialValue={proposal.description}
          placeholder={''}
          ariaLabel={t('agent.proposedTaskFacts.whatTitleIsAbout', {
            title: proposal.title,
          })}
          className="border-none bg-transparent p-0 text-muted-foreground text-sm"
        />
      )}

      {!made && attachments.length > 0 && (
        <AttachmentTiles attachments={attachments} />
      )}
    </div>
  );
}
