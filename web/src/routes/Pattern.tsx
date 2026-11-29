import { useParams } from 'react-router';

import { PatternReview } from '@/components/features/maintenance/PatternReview';
import { TeamSectionPage } from '@/components/features/team/TeamSectionPage';
import { ScrollArea } from '@/components/ui/scroll-area';
import { nonEmpty } from '@/lib/non-empty';

export function Pattern() {
  const { slug, teamId, patternId } = useParams();

  if (!nonEmpty(slug) || !nonEmpty(teamId) || !nonEmpty(patternId)) {
    return null;
  }

  return (
    <TeamSectionPage section="insights" crumbs={[{ label: 'Pattern' }]}>
      <ScrollArea className="min-h-0 flex-1" contentClassName="min-h-full">
        <div className="mx-auto flex w-full max-w-3xl flex-col px-6 py-6 @xl/pane:px-8 @xl/pane:py-8">
          <PatternReview
            slug={slug}
            teamId={teamId}
            patternId={patternId}
            titled
          />
        </div>
      </ScrollArea>
    </TeamSectionPage>
  );
}
