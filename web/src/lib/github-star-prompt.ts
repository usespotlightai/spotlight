import { readSpotlightStar, starSpotlight } from '@/lib/api';
import { toast } from '@/lib/toast';

const SENT_KEY = 'spotlight.star-prompt.sent';
const DONE_KEY = 'spotlight.star-prompt.done';
const REPOSITORY_URL = 'https://github.com/usespotlightai/spotlight';
const SENT_BEFORE_ASKING = 5;
const IDLE_MS = 30_000;
const THANKS_MS = 5_000;
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'focus'] as const;
const TOAST_INSET_PX = 16;
const TOAST_CENTRE_PX = 192;
const THANKS_HALF_HEIGHT_PX = 24;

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

const celebrate = async (): Promise<void> => {
  try {
    const { default: confetti } = await import('canvas-confetti');
    await confetti({
      particleCount: 160,
      spread: 360,
      startVelocity: 38,
      gravity: 1.6,
      ticks: 140,
      origin: {
        x: 1 - (TOAST_INSET_PX + TOAST_CENTRE_PX) / window.innerWidth,
        y: 1 - (TOAST_INSET_PX + THANKS_HALF_HEIGHT_PX) / window.innerHeight,
      },
      disableForReducedMotion: true,
    });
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
      actionProps: { children: 'Starring', disabled: true },
    });

    if ((await starStatusOf(starSpotlight)) === 'starred') {
      finish();
      toast.close(id);
      toast.add({
        type: 'success',
        title: 'Thanks for the star',
        timeout: THANKS_MS,
      });
      void celebrate();
      return;
    }

    if ('userActivation' in navigator && !navigator.userActivation.isActive) {
      toast.update(id, {
        actionProps: { children: 'Open GitHub', onClick: openGitHub },
      });
      return;
    }

    openGitHub();
  };
  const id = toast.add({
    title: 'Enjoying Spotlight?',
    description: 'A star on GitHub helps other teams find Spotlight.',
    timeout: 0,
    onClose: finish,
    actionProps: {
      children: 'Star on GitHub',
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
