import { useState } from 'react';

import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { Button } from '@/components/ui/button';
import type { SessionUser } from '@/hooks/api/useSession';
import { updateApp } from '@/lib/app-update';

type SidebarAccountProps = {
  person: SessionUser;
  workspaceName: string;
  newer: boolean;
};

export function SidebarAccount({
  person,
  workspaceName,
  newer,
}: SidebarAccountProps) {
  const [updating, setUpdating] = useState(false);

  return (
    <div
      data-slot="sidebar-account"
      className="flex shrink-0 items-center gap-2.5 px-2 pt-2 pb-1"
    >
      <PersonAvatar person={person} size="md" />

      <div className="flex min-w-0 flex-1 flex-col">
        <p className="truncate font-medium text-foreground text-sm">
          {person.name}
        </p>
        <p className="truncate text-muted-foreground text-xs">
          {workspaceName}
        </p>
      </div>

      {newer && (
        <Button
          size="sm"
          disabled={updating}
          onClick={() => {
            setUpdating(true);
            void updateApp().finally(() => setUpdating(false));
          }}
        >
          {updating ? 'Updating…' : 'Update'}
        </Button>
      )}
    </div>
  );
}
