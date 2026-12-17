import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useSignOut } from '@/hooks/api/useSignOut';

export function LogOutMenuItem() {
  const signOut = useSignOut();

  return (
    <DropdownMenuItem onClick={() => signOut.mutate()}>
      Log out
    </DropdownMenuItem>
  );
}
