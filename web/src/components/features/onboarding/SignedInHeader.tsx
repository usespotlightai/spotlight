import { useSession } from '@/hooks/api/useSession';
import { useSignOut } from '@/hooks/api/useSignOut';
import { t } from '@/lib/i18n';

/** Who is signed in, and the way out, before there is a workspace. */
export function SignedInHeader() {
  const { data: session } = useSession();
  const signOut = useSignOut();

  return (
    <header className="absolute inset-x-0 top-0 flex items-start justify-between gap-4 p-4">
      <button
        type="button"
        onClick={() => signOut.mutate()}
        disabled={signOut.isPending}
        className="text-foreground text-sm outline-none transition-opacity hover:opacity-70 disabled:opacity-60"
      >
        {signOut.isPending
          ? t('pages.createWorkspace.logOutPending')
          : t('pages.createWorkspace.logOut')}
      </button>

      <p className="text-right text-sm leading-5">
        <span className="block text-muted-foreground">
          {t('pages.createWorkspace.loggedInAs')}
        </span>
        <span className="font-[450] text-foreground">
          {session?.user.email}
        </span>
      </p>
    </header>
  );
}
