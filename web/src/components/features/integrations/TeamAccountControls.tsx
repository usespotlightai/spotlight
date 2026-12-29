import { TeamAccountActions } from '@/components/features/integrations/TeamAccountActions';
import { TeamAccountButton } from '@/components/features/integrations/TeamAccountButton';
import type { Integration } from '@/lib/integration';

type TeamAccountControlsProps = {
  integration: Integration;
  teamId: string;
};

export function TeamAccountControls({
  integration,
  teamId,
}: TeamAccountControlsProps) {
  if (integration.connectionStatus !== 'connected') {
    return <TeamAccountButton integration={integration} teamId={teamId} />;
  }

  return (
    <div className="flex items-center gap-1">
      {integration.newHosts.length > 0 && (
        <TeamAccountButton integration={integration} teamId={teamId} again />
      )}
      <TeamAccountActions integration={integration} teamId={teamId} />
    </div>
  );
}
