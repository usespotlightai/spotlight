import type { SecretValueOrigin, WorkspaceSecretResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { since } from '@/lib/since';

export type WorkspaceSecret = WorkspaceSecretResponseDto;

const ORIGIN_LABELS: Record<SecretValueOrigin, string> = {
  awaiting: t('secrets.secret.origin.awaiting'),
  spotlight: t('secrets.secret.origin.spotlight'),
  terraform: t('secrets.secret.origin.terraform'),
};

const ORIGIN_NOTES: Record<SecretValueOrigin, string> = {
  awaiting: t('secrets.secret.originDescription.awaiting'),
  spotlight: t('secrets.secret.originDescription.spotlight'),
  terraform: t('secrets.secret.originDescription.terraform', {
    attribute: 'value_wo_version',
  }),
};

export const describeValue = (secret: WorkspaceSecret): string =>
  nonEmpty(secret.valueSetAt) && secret.valueOrigin === 'spotlight'
    ? t('secrets.secret.setSince', {
        since: since(secret.valueSetAt),
      })
    : ORIGIN_LABELS[secret.valueOrigin];

export const valueNote = (secret: WorkspaceSecret): string =>
  ORIGIN_NOTES[secret.valueOrigin];

export const awaitsValue = (secret: WorkspaceSecret): boolean =>
  secret.valueOrigin === 'awaiting';

export const showsValueLabel = (secret: WorkspaceSecret): boolean =>
  !(secret.settable && awaitsValue(secret));

export const setValueLabel = (secret: WorkspaceSecret): string =>
  awaitsValue(secret)
    ? t('secrets.secret.setValue')
    : t('secrets.secret.replaceValue');

export const setValueOfLabel = (secret: WorkspaceSecret): string =>
  awaitsValue(secret)
    ? t('secrets.secret.setValueLabel', { name: secret.name })
    : t('secrets.secret.replaceValueLabel', { name: secret.name });

export const allowsSandbox = (secret: WorkspaceSecret): boolean =>
  secret.sandbox === 'env';

export const SANDBOX_NOTE = t('secrets.secret.sandboxHint');

export const describeHosts = (secret: WorkspaceSecret): string =>
  secret.hosts.length > 0
    ? secret.hosts.join(', ')
    : t('secrets.secret.noHosts');

export const UNREACHED_LABEL = t('secrets.secret.unreached');

const UNUSED_NOTE = t('secrets.secret.unusedHint');
const UNDELIVERABLE_NOTE = t('secrets.secret.undeliverableHint');

export const unreachedNote = (secret: WorkspaceSecret): string | null => {
  const notes = [
    !secret.reach.usedByRuns && UNUSED_NOTE,
    !secret.reach.deliverable && UNDELIVERABLE_NOTE,
  ].filter((note) => note !== false);

  return notes.length > 0 ? notes.join(' ') : null;
};
