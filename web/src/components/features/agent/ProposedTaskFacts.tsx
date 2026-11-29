import { StationMention } from '@/components/features/board/column/StationMention';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { Listing } from '@/components/shared/Listing';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import type { Attachment } from '@/lib/attachment';
import { type Proposal, proposedStationOf } from '@/lib/chat';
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

const VERBS: Record<Proposal['state'], string> = {
  open: 'Start',
  dismissed: 'Start',
  replaced: 'Start',
  accepted: 'Creating',
  created: 'Created',
};

export function ProposedTaskFacts({
  slug,
  teamId,
  proposal,
  blockerTitles = [],
  attachments,
  titleId,
}: ProposedTaskFactsProps) {
  const station = proposedStationOf(proposal);
  const made = proposal.state === 'accepted' || proposal.state === 'created';

  return (
    <div className="flex flex-col gap-2">
      <Sentence>
        {VERBS[proposal.state]}{' '}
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
        </Mention>{' '}
        {nonEmpty(station) ? (
          <>
            at{' '}
            <StationMention
              name={station}
              position={proposal.stationPosition}
              count={proposal.stationCount}
              color={proposal.stationColor}
            />
          </>
        ) : (
          'at a station that was deleted'
        )}
        {blockerTitles.length > 0 && (
          <>
            , after{' '}
            <Listing
              items={blockerTitles.map((title) => ({
                key: title,
                node: <Mention title={title}>{title}</Mention>,
              }))}
            />
          </>
        )}
        .
      </Sentence>

      {!made && nonEmpty(proposal.description) && (
        <MarkdownEditor
          key={proposal.description}
          readOnly
          initialValue={proposal.description}
          placeholder=""
          ariaLabel={`What ${proposal.title} is about`}
          className="border-none bg-transparent p-0 text-muted-foreground text-sm"
        />
      )}

      {!made && attachments.length > 0 && (
        <AttachmentTiles attachments={attachments} />
      )}
    </div>
  );
}
