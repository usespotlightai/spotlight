import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

import { changesInPlace } from '@/lib/disclosure';
import { prefersReducedMotion } from '@/lib/motion';

const NEAR = 80;

const BIG_BLOCK = 0.4;

const READ_ON = 0.6;

// How long a scroll can still come from a wheel, a finger or a key.
const BY_HAND_MS = 400;

const SCROLL_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'PageUp', 'Home']);

export const SETTLE_MS = 1_000;

export function useStickToBottom<T extends HTMLElement>(
  jump?: unknown,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  const following = useRef(true);
  const pinnedAt = useRef(0);
  const settling = useRef(true);

  useEffect(() => {
    const el = ref.current;
    const content = el?.firstElementChild;
    if (!el || !content) {
      return;
    }

    let height: number | null = null;

    let movedAt = Number.NEGATIVE_INFINITY;
    let dragging = false;

    const byHand = () => dragging || performance.now() - movedAt < BY_HAND_MS;

    const onMove = () => {
      movedAt = performance.now();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) {
        onMove();
      }
    };

    // The scrollbar is beside what scrolls, not in it.
    const onPointerDown = (event: PointerEvent) => {
      dragging = event.target instanceof Node && !el.contains(event.target);
    };

    const onPointerUp = () => {
      if (dragging) {
        dragging = false;
        onMove();
      }
    };

    const near = () => el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;

    const unfollow = () => {
      following.current = false;
      pinnedAt.current = Number.POSITIVE_INFINITY;
    };

    const onScroll = () => {
      // What it shows changed size since, so the browser moved it, not the person.
      if (!byHand() && height !== null && el.scrollHeight !== height) {
        return;
      }

      if (near() || el.scrollTop >= pinnedAt.current) {
        following.current = true;
      } else {
        unfollow();
      }
    };

    const onClick = (event: MouseEvent) => {
      if (changesInPlace(event.target)) {
        unfollow();
      }
    };

    const grew = new ResizeObserver(() => {
      const added = height === null ? 0 : el.scrollHeight - height;
      height = el.scrollHeight;
      if (!following.current) {
        return;
      }

      if (
        !settling.current &&
        el.clientHeight > 0 &&
        added > el.clientHeight * BIG_BLOCK
      ) {
        const top = Math.min(
          el.scrollTop + el.clientHeight * READ_ON,
          el.scrollHeight - el.clientHeight,
        );
        unfollow();
        el.scrollTo({
          top,
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
        return;
      }

      el.scrollTop = el.scrollHeight;
      pinnedAt.current = el.scrollTop;
    });
    grew.observe(el);
    grew.observe(content);

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('click', onClick, { capture: true });
    el.addEventListener('wheel', onMove, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: true });
    el.addEventListener('keydown', onKeyDown);
    const around = el.parentElement;
    around?.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    return () => {
      grew.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('click', onClick, { capture: true });
      el.removeEventListener('wheel', onMove);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('keydown', onKeyDown);
      around?.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    following.current = true;
    settling.current = true;
    el.scrollTop = el.scrollHeight;
    pinnedAt.current = el.scrollTop;

    const settled = window.setTimeout(() => {
      settling.current = false;
    }, SETTLE_MS);
    return () => window.clearTimeout(settled);
  }, [jump]);

  return ref;
}
