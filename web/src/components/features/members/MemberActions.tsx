import { RowActionsTrigger } from '@/components/shared/RowActionsTrigger';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { t } from '@/lib/i18n';
import { type MemberChange, rolesOffered } from '@/lib/members';
import { isOneOf } from '@/lib/one-of';
import { nameOfRole, type Role } from '@/lib/role';

type MemberActionsProps = {
  name: string;
  role: Role;
  assignableRoles: readonly Role[];
  mayBeSuspended: boolean;
  mayBeUnsuspended: boolean;
  mayLeave: boolean;
  disabled: boolean;
  onChangeRole: (role: Role) => void;
  onAsk: (change: MemberChange) => void;
  onSuspend: () => void;
};

export function MemberActions({
  name,
  role,
  assignableRoles,
  mayBeSuspended,
  mayBeUnsuspended,
  mayLeave,
  disabled,
  onChangeRole,
  onAsk,
  onSuspend,
}: MemberActionsProps) {
  const offered = rolesOffered(role, assignableRoles);
  const changesRole = offered.length >= 2;

  if (!(changesRole || mayBeSuspended || mayBeUnsuspended || mayLeave)) {
    return null;
  }

  return (
    <DropdownMenu>
      <RowActionsTrigger
        label={t('members.memberActions.actionsForName', { name })}
        disabled={disabled}
      />

      <DropdownMenuContent align="end" sideOffset={6} className="min-w-40">
        {changesRole && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              {t('members.memberActions.changeRole')}
            </DropdownMenuSubTrigger>

            <DropdownMenuSubContent className="min-w-36">
              <DropdownMenuRadioGroup
                value={role}
                onValueChange={(next) => {
                  if (next !== role && isOneOf(offered, next)) {
                    onChangeRole(next);
                  }
                }}
              >
                {offered.map((each) => (
                  <DropdownMenuRadioItem key={each} value={each}>
                    {nameOfRole[each]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}

        {mayBeSuspended && (
          <DropdownMenuItem onClick={onSuspend}>
            {t('members.memberActions.suspend')}
          </DropdownMenuItem>
        )}

        {mayBeUnsuspended && (
          <DropdownMenuItem onClick={() => onAsk('unsuspend')}>
            {t('members.memberActions.unsuspend')}
          </DropdownMenuItem>
        )}

        {mayLeave && (
          <DropdownMenuItem onClick={() => onAsk('leave')}>
            {t('members.memberActions.leaveWorkspace')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
