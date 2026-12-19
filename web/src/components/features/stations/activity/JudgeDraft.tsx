import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router';

import { SECTION_LINK } from '@/components/shared/section-link';
import { Button } from '@/components/ui/button';
import { useProposeJudgeDraft } from '@/hooks/api/useCalibration';
import type { DraftRunResponseDto, JudgeDraftResponseDto } from '@/lib/api';
import { messageOf } from '@/lib/error';
import {
  ACCEPTED_FAILED,
  DRAFT_NOT_REPLAYED,
  DRAFT_OPENING,
  DRAFT_PATTERN,
  DRAFT_PROPOSE,
  type DraftPullRequestNote,
  draftPullRequestNote,
  SENT_BACK_PASSED,
  shownRuns,
} from '@/lib/judge-draft';
import { patternPath } from '@/lib/maintenance';
import { runPath } from '@/lib/run';

type Place = { slug: string; teamId: string };

function RunLinks({
  label,
  runs,
  slug,
  teamId,
}: Place & { label: string; runs: readonly DraftRunResponseDto[] }) {
  const { shown, more } = shownRuns(runs);

  return shown.length === 0 ? null : (
    <span className="text-muted-foreground break-words">
      {label}{' '}
      {shown.map((run, at) => (
        <span key={run.runId}>
          {at > 0 && ', '}
          <Link
            to={runPath(slug, teamId, run.runId)}
            className="text-foreground hover:underline"
          >
            {run.title ?? run.runId}
          </Link>
        </span>
      ))}
      {more > 0 && ` and ${more} more`}
    </span>
  );
}

// The runs and pattern a draft rests on, linked as the replay set and open work link them.
export function JudgeDraftLinks({
  draft,
  slug,
  teamId,
}: Place & { draft: JudgeDraftResponseDto }) {
  const pattern = draft.sentBack?.pattern ?? null;

  return (
    <>
      <RunLinks
        label={SENT_BACK_PASSED}
        runs={draft.sentBack?.runs ?? []}
        slug={slug}
        teamId={teamId}
      />
      {pattern !== null && (
        <span className="text-muted-foreground break-words">
          {DRAFT_PATTERN}{' '}
          <Link
            to={patternPath(slug, teamId, pattern.id)}
            className="text-foreground hover:underline"
          >
            {pattern.summary}
          </Link>
        </span>
      )}
      <RunLinks
        label={ACCEPTED_FAILED}
        runs={draft.accepted?.runs ?? []}
        slug={slug}
        teamId={teamId}
      />
    </>
  );
}

function PullRequestNote({ note }: { note: DraftPullRequestNote }) {
  return note.url !== null ? (
    <a
      href={note.url}
      target="_blank"
      rel="noopener noreferrer"
      className={SECTION_LINK}
    >
      {note.text}
      <ArrowUpRight aria-hidden className="size-3 shrink-0" />
    </a>
  ) : (
    <span
      role={note.alert ? 'alert' : 'status'}
      className="max-w-xs text-right text-muted-foreground text-xs"
    >
      {note.text}
    </span>
  );
}

// The cheap remedy for a reading off live: a config pull request with the drafted claims, then what became of it.
export function ProposeJudgeDraft({
  draft,
  teamId,
  stationId,
}: {
  draft: JudgeDraftResponseDto;
  teamId: string;
  stationId: string;
}) {
  const proposing = useProposeJudgeDraft();
  const note = draft.proposed ? draftPullRequestNote(draft.proposed) : null;

  if (!draft.proposable) {
    return note && <PullRequestNote note={note} />;
  }

  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <Button
        variant="outline"
        size="sm"
        disabled={proposing.isPending || proposing.isSuccess}
        onClick={() => proposing.mutate({ teamId, stationId })}
      >
        {proposing.isPending ? 'Proposing…' : DRAFT_PROPOSE}
      </Button>
      <span className="text-muted-foreground text-xs">
        {DRAFT_NOT_REPLAYED}
      </span>
      {note && !proposing.isSuccess && <PullRequestNote note={note} />}
      {proposing.isSuccess && (
        <span role="status" className="text-muted-foreground text-xs">
          {DRAFT_OPENING}
        </span>
      )}
      {proposing.isError && (
        <span
          role="alert"
          className="max-w-xs text-right text-destructive text-xs"
        >
          {messageOf(proposing.error, 'Could not propose the claims.')}
        </span>
      )}
    </span>
  );
}
