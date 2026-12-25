import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router';

import { SECTION_LINK } from '@/components/shared/section-link';
import { Translated } from '@/components/shared/Translated';
import { Button } from '@/components/ui/button';
import { useProposeJudgeDraft } from '@/hooks/api/useCalibration';
import type { DraftRunResponseDto, JudgeDraftResponseDto } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import {
  DRAFT_NOT_REPLAYED,
  DRAFT_OPENING,
  DRAFT_PROPOSE,
  type DraftPullRequestNote,
  draftPullRequestNote,
  shownRuns,
} from '@/lib/judge-draft';
import { patternPath } from '@/lib/maintenance';
import { runPath } from '@/lib/run';

type Place = { slug: string; teamId: string };

const LINES = 'text-muted-foreground break-words';

function RunLinks({
  runs,
  slug,
  teamId,
}: Place & { runs: readonly DraftRunResponseDto[] }) {
  const { shown, more } = shownRuns(runs);
  const links = (
    <>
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
    </>
  );

  return more > 0 ? (
    <Translated
      message="stations.judgeDraft.runsAndMore"
      parts={{ runs: links }}
      values={{ count: more }}
    />
  ) : (
    links
  );
}

// The runs and pattern a draft rests on, linked as the replay set and open work link them.
export function JudgeDraftLinks({
  draft,
  slug,
  teamId,
}: Place & { draft: JudgeDraftResponseDto }) {
  const sentBack = draft.sentBack?.runs ?? [];
  const accepted = draft.accepted?.runs ?? [];
  const pattern = draft.sentBack?.pattern ?? null;

  return (
    <>
      {sentBack.length > 0 && (
        <span className={LINES}>
          <Translated
            message="stations.judgeDraft.sentBackJudgePassed"
            parts={{
              runs: <RunLinks runs={sentBack} slug={slug} teamId={teamId} />,
            }}
          />
        </span>
      )}
      {pattern !== null && (
        <span className={LINES}>
          <Translated
            message="stations.judgeDraft.pattern"
            parts={{
              pattern: (
                <Link
                  to={patternPath(slug, teamId, pattern.id)}
                  className="text-foreground hover:underline"
                >
                  {pattern.summary}
                </Link>
              ),
            }}
          />
        </span>
      )}
      {accepted.length > 0 && (
        <span className={LINES}>
          <Translated
            message="stations.judgeDraft.acceptedJudgeFailed"
            parts={{
              runs: <RunLinks runs={accepted} slug={slug} teamId={teamId} />,
            }}
          />
        </span>
      )}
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
        {proposing.isPending
          ? t('stations.judgeDraft.proposing')
          : DRAFT_PROPOSE}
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
          {messageOf(
            proposing.error,
            t('stations.judgeDraft.couldNotProposeTheClaims'),
          )}
        </span>
      )}
    </span>
  );
}
