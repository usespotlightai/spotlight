import { RotateCw, UserPlus } from 'lucide-react';

import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAddTeamMember } from '@/hooks/api/useAddTeamMember';
import { useWorkspaceMembers } from '@/hooks/api/useWorkspaceMembers';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';

type AddTeamMemberProps = {
  slug: string | undefined;
  teamId: string | undefined;
  onInvite: () => void;
};

export function AddTeamMember({ slug, teamId, onInvite }: AddTeamMemberProps) {
  const members = useWorkspaceMembers(slug);
  const add = useAddTeamMember(slug, teamId);
  const addable = (members.data ?? []).filter(
    (member) => !member.teams.some((team) => team.id === teamId),
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={!nonEmpty(teamId) || add.isPending}
        render={<Button variant="outline" />}
      >
        {add.isPending
          ? t('settings.addTeamMember.adding')
          : t('settings.addTeamMember.addAMember')}
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" sideOffset={6} className="min-w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-muted-foreground">
            {t('settings.addTeamMember.inTheWorkspace')}
          </DropdownMenuLabel>

          {loading(members) && (
            <LoadingStatus
              label={t('settings.addTeamMember.loadingTheWorkspacesMembers')}
              className="flex flex-col gap-2 px-1.5 py-1.5"
            >
              <SkeletonLine className="w-36 text-sm" />
              <SkeletonLine className="w-28 text-sm" />
            </LoadingStatus>
          )}

          {failed(members) && (
            <>
              <p
                role="alert"
                className="px-1.5 py-1 text-muted-foreground text-sm"
              >
                {t('settings.addTeamMember.workspaceMembersCouldNotBe')}
              </p>
              <DropdownMenuItem
                closeOnClick={false}
                disabled={members.isFetching}
                onClick={() => void members.refetch()}
              >
                <RotateCw aria-hidden />
                {t('settings.addTeamMember.tryAgain')}
              </DropdownMenuItem>
            </>
          )}

          {members.data && addable.length === 0 && (
            <p className="px-1.5 py-1 text-muted-foreground text-sm">
              {t('settings.addTeamMember.everyoneInTheWorkspaceIs')}
            </p>
          )}

          {addable.map((member) => (
            <DropdownMenuItem
              key={member.id}
              onClick={() => {
                add.reset();
                add.mutate(member.id);
              }}
            >
              <span aria-hidden className="flex">
                <PersonAvatar person={member} />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{member.name}</span>{' '}
                <span className="truncate text-muted-foreground text-xs">
                  {member.email}
                </span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuItem onClick={onInvite}>
          <UserPlus aria-hidden />
          {t('settings.addTeamMember.inviteSomeoneNew')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
