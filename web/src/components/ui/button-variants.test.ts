import { describe, expect, it } from 'vitest';

import { buttonVariants } from '@/components/ui/button-variants';

describe('outline button', () => {
  const classes = buttonVariants({ variant: 'outline' }).split(' ');

  // `dark:bg-card` outranks a state's light-mode background, so each state
  // needs its own dark-mode class or it looks like the resting button.
  it.each([
    'dark:aria-[current=page]:bg-foreground/15',
    'dark:aria-expanded:bg-muted',
    'dark:data-[popup-open]:bg-muted',
  ])('keeps its state visible in dark mode: %s', (state) => {
    expect(classes).toContain('dark:bg-card');
    expect(classes).toContain(state);
  });

  it('outlines the current page in dark mode', () => {
    expect(classes).toContain('dark:aria-[current=page]:border-foreground/40');
  });
});
