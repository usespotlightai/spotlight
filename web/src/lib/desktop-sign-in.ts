export const pageInApp = (path: string | null): string =>
  path?.startsWith('/') && !path.startsWith('//') && !path.includes('\\')
    ? path
    : '/';

export const desktopSignedInLink = (code: string): string =>
  `spotlight://signed-in?code=${encodeURIComponent(code)}`;
