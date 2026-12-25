import { readSpotlightStar, starSpotlight } from '@/lib/api';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';

const SENT_KEY = 'spotlight.star-prompt.sent';
const DONE_KEY = 'spotlight.star-prompt.done';
const ACTION = t('integrations.githubStarPrompt.starOnGitHub');
const REPOSITORY_URL = 'https://github.com/usespotlightai/spotlight';
const SENT_BEFORE_ASKING = 5;
const IDLE_MS = 30_000;
const THANKS_MS = 5_000;
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'focus'] as const;
const CANNONS = [
  { angle: 65, origin: { x: 0, y: 1 } },
  { angle: 115, origin: { x: 1, y: 1 } },
] as const;
const FALL_MS = 6_000;
const SHOWN_TICKS = 3_000;

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const store = (key: string, value: string): boolean => {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

const isDone = (): boolean => stored(DONE_KEY) === 'true';

const finish = (): void => {
  store(DONE_KEY, 'true');
};

const sentSoFar = (): number => {
  const sent = Number.parseInt(stored(SENT_KEY) ?? '', 10);
  return Number.isNaN(sent) ? 0 : sent;
};

const idle = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const restart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!document.hasFocus()) {
          return;
        }
        for (const type of ACTIVITY) {
          window.removeEventListener(type, restart, true);
        }
        resolve();
      }, ms);
    };
    for (const type of ACTIVITY) {
      window.addEventListener(type, restart, { capture: true, passive: true });
    }
    restart();
  });

const starStatusOf = async (
  read: typeof readSpotlightStar | typeof starSpotlight,
): Promise<string | undefined> => {
  try {
    const { data } = await read();
    return data?.star;
  } catch {
    return undefined;
  }
};

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const celebrate = async (): Promise<void> => {
  try {
    const { default: confetti } = await import('canvas-confetti');
    for (const { angle, origin } of CANNONS) {
      void confetti({
        angle,
        origin,
        particleCount: 250,
        scalar: 1.8,
        spread: 55,
        startVelocity: 75,
        decay: 0.95,
        gravity: 3.5,
        ticks: SHOWN_TICKS,
        disableForReducedMotion: true,
      });
    }
    await pause(FALL_MS);
    confetti.reset();
  } catch {
    return;
  }
};

export const askForStar = (): void => {
  const openGitHub = () => {
    window.open(REPOSITORY_URL, '_blank', 'noopener');
    toast.close(id);
  };
  const starInPlace = async () => {
    toast.update(id, {
      actionProps: { children: ACTION, disabled: true },
    });

    if ((await starStatusOf(starSpotlight)) === 'starred') {
      finish();
      toast.update(id, {
        title: t('integrations.githubStarPrompt.thanksForTheStar'),
        actionProps: { children: ACTION, disabled: true },
        timeout: THANKS_MS,
      });
      void celebrate();
      return;
    }

    if ('userActivation' in navigator && !navigator.userActivation.isActive) {
      toast.update(id, {
        actionProps: { children: ACTION, onClick: openGitHub },
      });
      return;
    }

    openGitHub();
  };
  const id = toast.add({
    type: 'star',
    title: t('integrations.githubStarPrompt.enjoyingSpotlight'),
    description: t('integrations.githubStarPrompt.aStarOnGitHubHelps'),
    timeout: 0,
    onClose: finish,
    actionProps: {
      children: ACTION,
      onClick: () => void starInPlace(),
    },
  });
};

export const starPrompt = (): { countSentMessage: () => Promise<void> } => {
  let askedThisSession = false;

  const countSentMessage = async () => {
    if (askedThisSession || isDone()) {
      return;
    }

    const sent = sentSoFar() + 1;
    if (!store(SENT_KEY, String(sent)) || sent <= SENT_BEFORE_ASKING) {
      return;
    }

    askedThisSession = true;
    if ((await starStatusOf(readSpotlightStar)) === 'starred') {
      finish();
      return;
    }

    await idle(IDLE_MS);
    if (!isDone()) {
      askForStar();
    }
  };

  return { countSentMessage };
};

export const { countSentMessage } = starPrompt();
