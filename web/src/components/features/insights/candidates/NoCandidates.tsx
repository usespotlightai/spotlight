import { FlaskConical } from 'lucide-react';

import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { ButtonLink } from '@/components/ui/button-link';
import { nonEmpty } from '@/lib/non-empty';
import { linePath, teamPath } from '@/lib/team';

type NoCandidatesProps = {
  slug: string;
  teamId: string;
  lineId: string | null;
};

export function NoCandidates({ slug, teamId, lineId }: NoCandidatesProps) {
  return (
    <EmptyFrame>
      <EmptyState
        icon={FlaskConical}
        title="No candidates replayed in this period"
        action={
          <ButtonLink
            to={
              nonEmpty(lineId)
                ? linePath(slug, teamId, lineId)
                : teamPath(slug, teamId)
            }
            variant="outline"
          >
            {nonEmpty(lineId) ? 'Open the line' : 'Open the team’s lines'}
          </ButtonLink>
        }
      >
        Spotlight replays the candidates of each automatic search here.
      </EmptyState>
    </EmptyFrame>
  );
}
