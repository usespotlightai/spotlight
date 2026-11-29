import { useRef } from 'react';

import { useFrameStrip } from '@/hooks/useFrameStrip';
import { prefersReducedMotion } from '@/lib/motion';
import { cn } from '@/lib/utils';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

const FRAME_MS = 80;

type TerminalSpinnerProps = {
  className?: string;
  'aria-hidden'?: boolean;
};

export function TerminalSpinner({
  className,
  'aria-hidden': hidden = true,
}: TerminalSpinnerProps) {
  const strip = useRef<HTMLSpanElement>(null);
  const moving = !prefersReducedMotion();
  const glyphs = moving ? FRAMES : [FRAMES[0]];

  useFrameStrip(strip, FRAMES.length, FRAME_MS, moving);

  return (
    <span
      aria-hidden={hidden}
      className={cn(
        'inline-flex h-4 w-4 shrink-0 select-none items-start justify-center overflow-hidden text-base leading-4',
        className,
      )}
    >
      <span ref={strip} className="flex flex-col">
        {glyphs.map((glyph) => (
          <span key={glyph}>{glyph}</span>
        ))}
      </span>
    </span>
  );
}
