import { TrailLink } from '@/components/shell/layout/TrailLink';
import { Button } from '@/components/ui/button';
import { useUnlinkPattern } from '@/hooks/api/useMaintenance';
import { useSelectedPattern } from '@/hooks/useSelectedPattern';
import { t } from '@/lib/i18n';
import { linkedLineOf, type Pattern } from '@/lib/maintenance';

type PatternLinksProps = {
  slug: string;
  teamId: string;
  pattern: Pattern;
};

// The patterns Spotlight files with this one because their evidence overlaps, where they go together and why, and the patterns it merged into it, each with why.
export function PatternLinks({ slug, teamId, pattern }: PatternLinksProps) {
  const { pathOf } = useSelectedPattern(slug, teamId);
  const unlink = useUnlinkPattern();

  if (pattern.linked.length === 0 && pattern.merges.length === 0) {
    return null;
  }

  // On a linked pattern's page, it unlinks itself; on the lead's, each linked one.
  const unlinked = (patternId: string) => unlink.mutate({ teamId, patternId });

  return (
    <section data-slot="pattern-links" className="flex flex-col gap-3">
      {pattern.linked.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-4">
            <h4 className="font-medium text-foreground text-sm">
              {t('maintenance.patternLinks.filedTogetherWith')}
            </h4>
            {pattern.link !== null && (
              <Button
                variant="ghost"
                size="sm"
                disabled={unlink.isPending}
                onClick={() => unlinked(pattern.id)}
              >
                {t('maintenance.patternLinks.unlink')}
              </Button>
            )}
          </div>
          {pattern.linkRoute !== null && (
            <p data-slot="link-route" className="text-muted-foreground text-xs">
              {pattern.linkRoute}
            </p>
          )}
          {pattern.link !== null && (
            <p className="text-muted-foreground text-xs">
              {linkedLineOf(pattern.link.reason)}
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {pattern.linked.map((each) => (
              <li
                key={each.id}
                data-slot="linked-pattern"
                className="flex items-baseline justify-between gap-4 text-sm"
              >
                <span className="min-w-0">
                  <TrailLink
                    to={pathOf(each.id)}
                    className="text-foreground underline-offset-2 hover:underline"
                  >
                    {each.summary}
                  </TrailLink>
                  {each.reason !== null && (
                    <span className="mt-0.5 block text-muted-foreground text-xs">
                      {linkedLineOf(each.reason)}
                    </span>
                  )}
                </span>
                {pattern.link === null && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={unlink.isPending}
                    onClick={() => unlinked(each.id)}
                  >
                    {t('maintenance.patternLinks.unlink')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {pattern.merges.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="font-medium text-foreground text-sm">
            {t('maintenance.patternLinks.mergedPatterns')}
          </h4>
          <ul className="flex flex-col gap-2">
            {pattern.merges.map((each) => (
              <li
                key={`${each.at}-${each.summary}`}
                data-slot="merged-pattern"
                className="text-sm"
              >
                <span className="text-foreground">{each.summary}</span>
                <span className="mt-0.5 block text-muted-foreground text-xs">
                  {each.reason}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {unlink.isError && (
        <p role="alert" className="text-destructive text-sm">
          {unlink.error.message}
        </p>
      )}
    </section>
  );
}
