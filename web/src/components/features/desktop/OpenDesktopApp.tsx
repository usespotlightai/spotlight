import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { Button } from '@/components/ui/button';
import { useOpenDesktopApp } from '@/hooks/useOpenDesktopApp';
import { openInDesktop } from '@/lib/desktop';

type OpenDesktopAppProps = {
  challenge: string;
  email: string;
};

export function OpenDesktopApp({ challenge, email }: OpenDesktopAppProps) {
  const { link, failed } = useOpenDesktopApp(challenge);

  if (failed) {
    return (
      <AuthTitle title="Login didn’t finish">
        Please log in from the Spotlight app again.
      </AuthTitle>
    );
  }

  if (link === null) {
    return (
      <AuthTitle title="Opening the Spotlight app…">
        Logged in as {email}.
      </AuthTitle>
    );
  }

  return (
    <>
      <AuthTitle title="Opened the Spotlight app">
        Logged in as {email}. You can close this tab.
      </AuthTitle>
      <Button
        variant="outline"
        size="lg"
        className="self-center rounded-full bg-card px-6 shadow-none"
        onClick={() => openInDesktop(link)}
      >
        Open the app again
      </Button>
    </>
  );
}
