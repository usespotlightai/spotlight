import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { useConnectSlack } from '@/hooks/api/useConnectSlack';
import type { SlackConnectionResponseDto } from '@/lib/api';
import { DOCS_URL } from '@/lib/docs';
import { t } from '@/lib/i18n';

const GUIDE = `${DOCS_URL}/docs/integrations/ask-spotlight-in-slack`;

type SlackNeedProps = {
  slug: string;
  teamId: string;
  slack: SlackConnectionResponseDto;
  admin: boolean;
};

export function SlackNeed({ slug, teamId, slack, admin }: SlackNeedProps) {
  const connect = useConnectSlack(slug, teamId);

  if (slack.status !== 'not-connected') {
    return null;
  }

  if (!slack.available) {
    return (
      <ButtonLink data-need="slack" href={GUIDE} variant="outline">
        {t('integrations.slackNeed.openGuide')}
      </ButtonLink>
    );
  }

  if (!admin) {
    return (
      <span className="text-muted-foreground text-xs">
        {t('integrations.integrationNeed.waitingForAdmin')}
      </span>
    );
  }

  return (
    <Button
      data-need="slack"
      variant="default"
      disabled={connect.isPending}
      onClick={() => connect.mutate()}
    >
      {connect.isPending
        ? t('integrations.slackNeed.connecting')
        : t('integrations.slackNeed.connect')}
    </Button>
  );
}
