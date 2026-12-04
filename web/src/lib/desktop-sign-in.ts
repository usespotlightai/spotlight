import { isAppPath } from '@/lib/custom-settings-page-element';

export const pageInApp = (path: string | null): string =>
  isAppPath(path) ? path : '/';

export const desktopSignedInLink = (code: string): string =>
  `spotlight://signed-in?code=${encodeURIComponent(code)}`;
