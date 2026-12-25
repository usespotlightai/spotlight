import { GitHubAppLink } from '@/components/features/integrations/GitHubAppLink';
import { IntegrationFacts } from '@/components/features/integrations/IntegrationFacts';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { WarningTooltip } from '@/components/shared/WarningTooltip';
import { inaccessibleOf } from '@/lib/github';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type GitHubDetailsProps = {
  slug: string;
  installed: boolean;
  href: string | null;
  accessible: readonly string[];
  used: readonly string[];
};

export function GitHubDetails({
  slug,
  installed,
  href,
  accessible,
  used,
}: GitHubDetailsProps) {
  const inaccessible = inaccessibleOf(used, accessible);

  return (
    <IntegrationFacts>
      <FactRow>
        <dt className={FACT_LABEL}>{t('integrations.gitHubDetails.app')}</dt>
        <dd className={FACT_VALUE}>
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div className="flex min-w-0 flex-1 basis-40 flex-col">
              <span
                className={
                  installed ? 'text-foreground' : 'text-muted-foreground'
                }
              >
                {installed
                  ? t('integrations.gitHubDetails.installed')
                  : t('integrations.gitHubDetails.notInstalled')}
              </span>
              <span className="text-muted-foreground text-xs leading-5">
                {t('integrations.gitHubDetails.agentsReadCodeAndOpen')}
              </span>
            </div>
            {nonEmpty(href) && (
              <GitHubAppLink slug={slug} href={href} installed={installed} />
            )}
          </div>
        </dd>
      </FactRow>

      {installed && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.gitHubDetails.canAccess')}
          </dt>
          <dd className={FACT_VALUE}>
            {accessible.length > 0
              ? accessible.join(', ')
              : t('integrations.gitHubDetails.noRepositories')}
          </dd>
        </FactRow>
      )}

      {used.length > 0 && (
        <FactRow>
          <dt className={FACT_LABEL}>
            {t('integrations.gitHubDetails.linesUse')}
          </dt>
          <dd className={FACT_VALUE}>
            <ul className="flex flex-wrap gap-x-3 gap-y-1">
              {used.map((repository) => (
                <li key={repository} className="flex items-center gap-1.5">
                  {repository}
                  {inaccessible.has(repository) && (
                    <WarningTooltip
                      tone="destructive"
                      label={t('integrations.gitHubDetails.notAccessible')}
                      tooltip={t(
                        'integrations.gitHubDetails.theAppCantAccessRepository',
                        { repository },
                      )}
                    />
                  )}
                </li>
              ))}
            </ul>
          </dd>
        </FactRow>
      )}
    </IntegrationFacts>
  );
}
