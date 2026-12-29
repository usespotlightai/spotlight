import { TriangleAlert } from 'lucide-react';

import { SecretValue } from '@/components/features/secrets/SecretValue';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { WarningTooltip } from '@/components/shared/WarningTooltip';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { runnersPath } from '@/lib/runner';
import {
  secretNote,
  UNREACHED_LABEL,
  unreachedNote,
  type WorkspaceSecret,
} from '@/lib/secret';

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
        aria-label={t('secrets.secretRow.unreachedLabel')}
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

export function SecretRow({ slug, secret, onSetValue }: SecretRowProps) {
  const note = unreachedNote(secret);

  return (
    <li data-slot="secret-row">
      <SettingsRow label={secret.name} code stack tooltip={secretNote(secret)}>
        <span className="flex items-center gap-3">
          {nonEmpty(note) && (
            <Unreached slug={slug} secret={secret} note={note} />
          )}
          <SecretValue secret={secret} onSetValue={onSetValue} />
        </span>
      </SettingsRow>
    </li>
  );
}
