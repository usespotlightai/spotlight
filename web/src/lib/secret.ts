import type { SecretValueOrigin, WorkspaceSecretResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { since } from '@/lib/since';

export type WorkspaceSecret = WorkspaceSecretResponseDto;

const ORIGIN_LABELS: Record<SecretValueOrigin, string> = {
  awaiting: t('secrets.secret.awaitingAValue'),
  spotlight: t('secrets.secret.storedInSpotlight'),
  terraform: t('secrets.secret.setByTerraform'),
};

const ORIGIN_NOTES: Record<SecretValueOrigin, string> = {
  awaiting: t('secrets.secret.runsThatNeedThisSecret'),
  spotlight: t('secrets.secret.terraformDoesNotSetThis'),
  terraform: t('secrets.secret.terraformSetsThisValueWith', {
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
    ? t('secrets.secret.setValueOf', { name: secret.name })
    : t('secrets.secret.replaceValueOf', { name: secret.name });

export const allowsSandbox = (secret: WorkspaceSecret): boolean =>
  secret.sandbox === 'env';

export const SANDBOX_NOTE = t('secrets.secret.aHarnessProfileCanGive');

export const describeHosts = (secret: WorkspaceSecret): string =>
  secret.hosts.length > 0
    ? secret.hosts.join(', ')
    : t('secrets.secret.sentToNoHost');

export const UNREACHED_LABEL = t('secrets.secret.noRunReceivesIt');

const UNUSED_NOTE = t('secrets.secret.noHarnessProfileOrIntegration');
const UNDELIVERABLE_NOTE = t('secrets.secret.noRunnerPoolHasEgress');

export const unreachedNote = (secret: WorkspaceSecret): string | null => {
  const notes = [
    !secret.reach.usedByRuns && UNUSED_NOTE,
    !secret.reach.deliverable && UNDELIVERABLE_NOTE,
  ].filter((note) => note !== false);

  return notes.length > 0 ? notes.join(' ') : null;
};
