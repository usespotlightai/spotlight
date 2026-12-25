import { ChevronDown } from 'lucide-react';
import { useId } from 'react';

import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useConnectGitHubInstallation } from '@/hooks/api/useConnectGitHubInstallation';
import { useGitHubInstallations } from '@/hooks/api/useGitHubInstallations';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type ConnectGitHubProps = {
  slug: string;
  installUrl: string;
  size?: 'sm' | 'md';
  align?: 'start' | 'end';
};

export function ConnectGitHub({
  slug,
  installUrl,
  size = 'md',
  align = 'start',
}: ConnectGitHubProps) {
  const installations = useGitHubInstallations(slug);
  const connect = useConnectGitHubInstallation(slug);
  const found = installations.data ?? [];
  const hint = useId();

  if (found.length === 0) {
    return (
      <ButtonLink
        href={installUrl}
        target="_self"
        data-need="github"
        size={size}
      >
        {t('integrations.connectGitHub.installOnGitHub')}
      </ButtonLink>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-need="github"
        disabled={connect.isPending}
        render={<Button size={size} />}
      >
        {t('integrations.connectGitHub.connectGitHub')}
        <ChevronDown className="size-3.5" aria-hidden />
      </DropdownMenuTrigger>

      <DropdownMenuContent align={align} className="w-auto min-w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            {t('integrations.connectGitHub.installedOn')}
          </DropdownMenuLabel>
          {found.map((each) => (
            <DropdownMenuItem
              key={each.id}
              closeOnClick
              disabled={each.usedElsewhere}
              aria-describedby={each.usedElsewhere ? hint : undefined}
              onClick={() => connect.mutate(each.id)}
              className={cn(each.usedElsewhere && 'flex-col items-start gap-0')}
            >
              <div>{each.account}</div>
              {each.usedElsewhere && (
                <div className="text-muted-foreground text-xs">
                  {each.usedBy === null
                    ? t('integrations.connectGitHub.usedByAnotherWorkspace')
                    : t('integrations.connectGitHub.usedBy', {
                        workspace: each.usedBy,
                      })}
                </div>
              )}
            </DropdownMenuItem>
          ))}
          {found.some((each) => each.usedElsewhere) && (
            <p
              id={hint}
              className="max-w-60 px-1.5 py-1 text-muted-foreground text-xs leading-5"
            >
              {t('integrations.connectGitHub.anInstallationServesOneWorkspace')}
            </p>
          )}
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          closeOnClick
          render={
            <a href={installUrl}>
              {t('integrations.connectGitHub.installOnAnotherAccount')}
            </a>
          }
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
