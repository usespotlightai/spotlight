import { desktopApp } from '@/lib/desktop';

/** Opens the sign-in page of another service. The desktop app opens it in the browser. */
export const leaveTo = (url: string): void => {
  const app = desktopApp();

  if (app) {
    app.authorize(url);
  } else {
    window.location.href = url;
  }
};
