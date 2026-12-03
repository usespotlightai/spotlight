import { useCallback, useEffect, useRef } from 'react';

const LAUNCH_WAIT_MS = 2_000;

type LaunchCheckResult = {
  launched: () => void;
};

export function useLaunchCheck(
  onMissed: () => void,
  waitMs = LAUNCH_WAIT_MS,
): LaunchCheckResult {
  const missed = useRef(onMissed);
  const stop = useRef<() => void>(() => {});

  useEffect(() => {
    missed.current = onMissed;
  });

  useEffect(() => () => stop.current(), []);

  const launched = useCallback(() => {
    stop.current();

    const left = () => stop.current();
    const timer = setTimeout(() => {
      stop.current();
      if (document.visibilityState === 'visible' && document.hasFocus()) {
        missed.current();
      }
    }, waitMs);

    window.addEventListener('blur', left);
    document.addEventListener('visibilitychange', left);
    stop.current = () => {
      clearTimeout(timer);
      window.removeEventListener('blur', left);
      document.removeEventListener('visibilitychange', left);
      stop.current = () => {};
    };
  }, [waitMs]);

  return { launched };
}
