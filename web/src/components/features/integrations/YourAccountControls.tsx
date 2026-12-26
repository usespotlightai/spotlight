import { YourAccountActions } from '@/components/features/integrations/YourAccountActions';
import { YourAccountButton } from '@/components/features/integrations/YourAccountButton';
import type { Integration, MyConnection } from '@/lib/integration';

type YourAccountControlsProps = {
  integration: Integration;
  teamId: string;
  mine: MyConnection | null;
};

export function YourAccountControls({
  integration,
  teamId,
  mine,
}: YourAccountControlsProps) {
  if (!mine) {
    return <YourAccountButton integration={integration} teamId={teamId} />;
  }

  return (
    <div className="flex items-center gap-1">
      {mine.newHosts.length > 0 && (
        <YourAccountButton integration={integration} teamId={teamId} again />
      )}
      <YourAccountActions integration={integration} teamId={teamId} />
    </div>
  );
}
