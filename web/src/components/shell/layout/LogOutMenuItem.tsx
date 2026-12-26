import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useSignOut } from '@/hooks/api/useSignOut';
import { t } from '@/lib/i18n';

export function LogOutMenuItem() {
  const signOut = useSignOut();

  return (
    <DropdownMenuItem onClick={() => signOut.mutate()}>
      {t('shell.logOutMenuItem.logOut')}
    </DropdownMenuItem>
  );
}
