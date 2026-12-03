import { act, renderHook } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { useCollapsedSidebar } from '@/hooks/useCollapsedSidebar';

const sidebarIn = (narrow: boolean) =>
  renderHook(
    ({ narrow: now }: { narrow: boolean }) =>
      useCollapsedSidebar(
        createRef<HTMLElement>(),
        createRef<HTMLElement>(),
        now,
      ),
    { initialProps: { narrow } },
  );

describe('useCollapsedSidebar', () => {
  afterEach(() => localStorage.clear());

  it('pins the collapsed sidebar over the page', () => {
    const { result } = sidebarIn(true);

    act(() => result.current.pin());

    expect(result.current.pinned).toBe(true);
    expect(result.current.floating).toBe(true);
  });

  it('docks a pin when the width changes, also once the width changes back', () => {
    localStorage.setItem('spotlight.sidebar-collapsed', 'true');
    const { result, rerender } = sidebarIn(false);
    act(() => result.current.pin());

    rerender({ narrow: true });
    expect(result.current.pinned).toBe(false);

    rerender({ narrow: false });
    expect(result.current.pinned).toBe(false);
    expect(result.current.floating).toBe(false);
  });
});
