import { t } from '@/lib/i18n';
import { teamSettingsPath } from '@/lib/settings';

const KEY = 'spotlight:slack-from';

type Whence = { readonly slug: string; readonly teamId: string };

const isWhence = (value: unknown): value is Whence =>
  typeof value === 'object' &&
  value !== null &&
  'slug' in value &&
  typeof value.slug === 'string' &&
  'teamId' in value &&
  typeof value.teamId === 'string';

/** Keeps the team whose page someone leaves for Slack, as Slack returns to no team. */
export const leftForSlack = (whence: Whence): void => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(whence));
  } catch {}
};

/** The page that someone left for Slack, with how it ended there. */
export const slackReturnPath = (
  result: string,
  slug?: string,
): string | null => {
  try {
    const whence: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');

    return isWhence(whence) && (slug === undefined || whence.slug === slug)
      ? `${teamSettingsPath(whence.slug, whence.teamId, 'integrations')}?${new URLSearchParams({ slack: result })}`
      : null;
  } catch {
    return null;
  }
};

/** Why Slack was not connected, or null when it was. */
export const formatSlackProblem = (result: string): string | null => {
  switch (result) {
    case 'connected':
      return null;
    case 'not-allowed':
      return t('integrations.slackReturn.notAllowed');
    case 'other-workspace':
      return t('integrations.slackReturn.otherWorkspace');
    case 'disconnecting':
      return t('integrations.slackReturn.disconnecting');
    default:
      return t('integrations.slackReturn.failed');
  }
};
