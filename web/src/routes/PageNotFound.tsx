import { ButtonLink } from '@/components/ui/button-link';
import { useWindowTitle } from '@/hooks/useWindowTitle';
import { t } from '@/lib/i18n';

const TITLE = t('pages.pageNotFound.pageNotFound');

// An address outside every workspace that no page has: say so, rather than
// open the inbox as if it were asked for.
export function PageNotFound() {
  useWindowTitle(`${TITLE} | Spotlight`);

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 px-4">
      <h1 className="font-medium text-2xl tracking-tight">{TITLE}</h1>
      <p className="max-w-sm text-center text-muted-foreground text-sm">
        {t('pages.pageNotFound.spotlightHasNoPageAt')}
      </p>
      <ButtonLink to="/" variant="outline">
        {t('pages.pageNotFound.openSpotlight')}
      </ButtonLink>
    </main>
  );
}
