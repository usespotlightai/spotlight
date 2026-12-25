import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { useLines } from '@/hooks/api/useLines';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { linePath } from '@/lib/team';

const CREATE = t('team.createTaskLink.createATask');

export function CreateTaskLink({
  slug,
  teamId,
}: {
  slug: string;
  teamId: string | undefined;
}) {
  const { data: lines } = useLines(teamId);
  const line = lines?.[0];

  return nonEmpty(teamId) && line ? (
    <ButtonLink to={linePath(slug, teamId, line.id)} variant="outline">
      {CREATE}
    </ButtonLink>
  ) : (
    <Button type="button" variant="outline" disabled>
      {CREATE}
    </Button>
  );
}
