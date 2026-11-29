import { DisputedClaimCard } from '@/components/features/inbox/disagreements/DisputedClaimCard';
import { JudgeDisagreementCard } from '@/components/features/inbox/disagreements/JudgeDisagreementCard';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import { useRunScores } from '@/hooks/api/useRunScores';
import {
  claimDecisionId,
  DISPUTED_CLAIMS_LABEL,
  disputedClaimsOf,
  type JudgeDisagreement,
} from '@/lib/judge-disagreement';
import { loading } from '@/lib/query';

type JudgeDisagreementItemProps = {
  slug: string;
  teamId: string;
  disagreement: JudgeDisagreement;
  claim?: number;
};

export function JudgeDisagreementItem({
  slug,
  teamId,
  disagreement,
  claim,
}: JudgeDisagreementItemProps) {
  const scores = useRunScores(teamId, disagreement.runId);
  const disputed = disputedClaimsOf(disagreement);
  const shown =
    claim === undefined
      ? disputed
      : disputed.filter((each) => each.index === claim);

  return (
    <div data-slot="judge-disagreement-item" className="flex flex-col gap-2">
      {disputed.length > 0 ? (
        <ul aria-label={DISPUTED_CLAIMS_LABEL} className="flex flex-col gap-3">
          {shown.map((each) => {
            const id = claimDecisionId(each.index);
            const card = (
              <DisputedClaimCard
                slug={slug}
                teamId={teamId}
                disagreement={disagreement}
                claim={each}
                scores={scores.data}
                loading={loading(scores)}
              />
            );

            return claim === undefined ? (
              <li key={each.index}>
                <Dockable id={id}>{card}</Dockable>
              </li>
            ) : (
              <li key={each.index}>{card}</li>
            );
          })}
        </ul>
      ) : (
        <JudgeDisagreementCard
          slug={slug}
          teamId={teamId}
          disagreement={disagreement}
        />
      )}
    </div>
  );
}
