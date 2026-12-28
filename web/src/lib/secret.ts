import type { SecretValueOrigin, WorkspaceSecretResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { since } from '@/lib/since';
import type { TooltipNote } from '@/lib/tooltip-note';

export type WorkspaceSecret = WorkspaceSecretResponseDto;

const ORIGIN_LABELS: Record<SecretValueOrigin, string> = {
  awaiting: t('secrets.secret.origin.awaiting'),
  spotlight: t('secrets.secret.origin.spotlight'),
  terraform: t('secrets.secret.origin.terraform'),
};

export const describeValue = (secret: WorkspaceSecret): string =>
  nonEmpty(secret.valueSetAt) && secret.valueOrigin === 'spotlight'
    ? t('secrets.secret.setAgo', {
        since: since(secret.valueSetAt),
      })
    : ORIGIN_LABELS[secret.valueOrigin];

export const awaitsValue = (secret: WorkspaceSecret): boolean =>
  secret.valueOrigin === 'awaiting';

export const setValueOfLabel = (secret: WorkspaceSecret): string =>
  awaitsValue(secret)
    ? t('secrets.secret.setValueLabel', { name: secret.name })
    : t('secrets.secret.replaceValueLabel', { name: secret.name });

export const allowsSandbox = (secret: WorkspaceSecret): boolean =>
  secret.sandbox === 'env';

const valueNote = (secret: WorkspaceSecret): string => {
  switch (secret.valueOrigin) {
    case 'awaiting':
      return t('secrets.secret.missing');
    case 'terraform':
      return t('secrets.secret.changeInTerraform', {
        attribute: 'value_wo_version',
      });
    case 'spotlight':
      return describeValue(secret);
  }
};

export const secretNote = (secret: WorkspaceSecret): TooltipNote => ({
  rows: [
    [
      t('secrets.secret.hosts'),
      secret.hosts.length > 0
        ? secret.hosts.join(', ')
        : t('secrets.secret.noHost'),
    ],
    [t('secrets.secret.value'), valueNote(secret)],
    ...(allowsSandbox(secret)
      ? [
          [
            t('secrets.secret.sandbox'),
            t('secrets.secret.sandboxAllowed'),
          ] as const,
        ]
      : []),
  ],
});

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
