import { StationIcon } from '@/components/features/board/column/StationIcon';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import type { Attachment } from '@/lib/attachment';
import { type Proposal, proposedStationOf } from '@/lib/chat';
import { nonEmpty } from '@/lib/non-empty';
import { stationShare } from '@/lib/station';
import { taskPath } from '@/lib/task';

type ProposedTaskFactsProps = {
  slug: string;
  teamId: string;
  proposal: Proposal;
  blockerTitles?: readonly string[];
  attachments: readonly Attachment[];
  titleId: string;
};

const NAMES = new Intl.ListFormat('en', { type: 'conjunction' });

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
    <dl>
      <FactRow>
        <dt className={FACT_LABEL}>Task</dt>
        <dd>
          {nonEmpty(proposal.taskId) ? (
            <TrailLink
              id={titleId}
              data-focus-next
              to={taskPath(slug, teamId, proposal.taskId)}
              className={`${FACT_VALUE} -mx-1.5 rounded-md box-decoration-clone px-1.5 py-0.5 outline-none pointer-coarse:py-1.5 transition-colors hover:bg-accent focus-visible:bg-accent`}
            >
              {proposal.title}
            </TrailLink>
          ) : (
            <p id={titleId} className={FACT_VALUE}>
              {proposal.title}
            </p>
          )}
        </dd>
      </FactRow>

      <FactRow>
        <dt className={FACT_LABEL}>Station</dt>
        <dd>
          {nonEmpty(station) ? (
            <p className={`${FACT_VALUE} flex items-center gap-2`}>
              <StationIcon
                share={stationShare(
                  proposal.stationPosition ?? 0,
                  proposal.stationCount ?? 1,
                )}
                color={proposal.stationColor ?? undefined}
              />
              <span className="min-w-0 truncate" title={station}>
                {station}
              </span>
            </p>
          ) : (
            <p className={`${FACT_VALUE} text-muted-foreground`}>
              Station deleted
            </p>
          )}
        </dd>
      </FactRow>

      {blockerTitles.length > 0 && (
        <FactRow>
          <dt className={FACT_LABEL}>Blocked by</dt>
          <dd>
            <p className={FACT_VALUE}>{NAMES.format(blockerTitles)}</p>
          </dd>
        </FactRow>
      )}

      {!made && nonEmpty(proposal.description) && (
        <FactRow>
          <dt className={FACT_LABEL}>Details</dt>
          <dd>
            <MarkdownEditor
              key={proposal.description}
              readOnly
              initialValue={proposal.description}
              placeholder=""
              ariaLabel={`What ${proposal.title} is about`}
              className="border-none bg-transparent p-0 text-sm"
            />
          </dd>
        </FactRow>
      )}

      {!made && attachments.length > 0 && (
        <FactRow>
          <dt className={FACT_LABEL}>Files</dt>
          <dd>
            <AttachmentTiles attachments={attachments} />
          </dd>
        </FactRow>
      )}
    </dl>
  );
}
