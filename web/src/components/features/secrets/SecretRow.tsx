import { LockKeyhole, TriangleAlert } from 'lucide-react';
import type { ComponentProps } from 'react';

import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { RowIcon } from '@/components/shared/RowIcon';
import { WarningTooltip } from '@/components/shared/WarningTooltip';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { runnersPath } from '@/lib/runner';
import {
  awaitsValue,
  describeHosts,
  describeValue,
  allowsSandbox,
  SANDBOX_NOTE,
  setValueLabel,
  setValueOfLabel,
  showsValueLabel,
  UNREACHED_LABEL,
  unreachedNote,
  valueNote,
  type WorkspaceSecret,
} from '@/lib/secret';
import { cn } from '@/lib/utils';

type SecretRowProps = {
  slug: string;
  secret: WorkspaceSecret;
  onSetValue: () => void;
};

type UnreachedProps = {
  slug: string;
  secret: WorkspaceSecret;
  note: string;
};

function Unreached({ slug, secret, note }: UnreachedProps) {
  if (secret.reach.deliverable) {
    return (
      <WarningTooltip tone="warning" label={UNREACHED_LABEL} tooltip={note} />
    );
  }

  return (
    <WithTooltip tooltip={note} named={UNREACHED_LABEL}>
      <TrailLink
        to={runnersPath(slug)}
        aria-label={t('secrets.secretRow.noRunReceivesItSeeRunners')}
        className="inline-flex shrink-0"
      >
        <TriangleAlert
          aria-hidden
          className="size-3.5 text-amber-600 dark:text-amber-400"
        />
      </TrailLink>
    </WithTooltip>
  );
}

type SetValueButtonProps = ComponentProps<typeof Button> & {
  secret: WorkspaceSecret;
  onSetValue: () => void;
};

function SetValueButton({ secret, onSetValue, ...props }: SetValueButtonProps) {
  return (
    <Button
      variant="outline"
      size="sm"
      {...props}
      aria-label={setValueOfLabel(secret)}
      onClick={onSetValue}
    >
      {setValueLabel(secret)}
    </Button>
  );
}

export function SecretRow({ slug, secret, onSetValue }: SecretRowProps) {
  const note = unreachedNote(secret);

  return (
    <li data-slot="secret-row">
      <SettingsRow
        label={secret.name}
        leading={<RowIcon icon={LockKeyhole} />}
        description={describeHosts(secret)}
        stack
      >
        <div className="flex items-center gap-3">
          {nonEmpty(note) && (
            <Unreached slug={slug} secret={secret} note={note} />
          )}

          {allowsSandbox(secret) && (
            <WithTooltip tooltip={SANDBOX_NOTE}>
              <span className="whitespace-nowrap text-xs text-muted-foreground">
                {t('secrets.secretRow.canEnterSandboxes')}
              </span>
            </WithTooltip>
          )}

          {showsValueLabel(secret) && (
            <WithTooltip tooltip={valueNote(secret)}>
              <span
                className={cn(
                  'whitespace-nowrap text-xs tabular-nums',
                  awaitsValue(secret)
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-muted-foreground',
                )}
              >
                {describeValue(secret)}
              </span>
            </WithTooltip>
          )}

          {secret.settable &&
            (awaitsValue(secret) ? (
              <WithTooltip tooltip={valueNote(secret)}>
                <SetValueButton secret={secret} onSetValue={onSetValue} />
              </WithTooltip>
            ) : (
              <SetValueButton secret={secret} onSetValue={onSetValue} />
            ))}
        </div>
      </SettingsRow>
    </li>
  );
}
