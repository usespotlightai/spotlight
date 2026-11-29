import { useRef } from 'react';
import { Link } from 'react-router';

import { useOpenIntent } from '@/hooks/useOpenIntent';
import { useSlidingLine } from '@/hooks/useSlidingLine';
import { useTabIndicator } from '@/hooks/useTabIndicator';
import { useTabStrip } from '@/hooks/useTabStrip';
import { cn } from '@/lib/utils';

type TabLink<T extends string> = {
  readonly id: T;
  readonly label: string;
  readonly to: string;
};

type TabLinksProps<T extends string> = {
  label: string;
  tabs: readonly TabLink<T>[];
  current: T;
  className?: string;
  onIntent?: (id: T) => void;
};

const TAB =
  'flex h-9 shrink-0 items-center px-2 text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset';

export function TabLinks<T extends string>({
  label,
  tabs,
  current,
  className,
  onIntent,
}: TabLinksProps<T>) {
  const nav = useRef<HTMLElement>(null);
  const indicator = useTabIndicator(nav, current);
  const fade = useTabStrip(nav, current);

  return (
    <nav
      ref={nav}
      aria-label={label}
      style={fade}
      className={cn(
        'relative flex shrink-0 scroll-px-6 items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none]',
        className,
      )}
    >
      {tabs.map((tab) => (
        <TabLink
          key={tab.id}
          tab={tab}
          current={tab.id === current}
          className={cn(TAB, tab.id === current && 'text-foreground')}
          onIntent={onIntent && tab.id !== current ? onIntent : undefined}
        />
      ))}

      {indicator && (
        <TabUnderline left={indicator.left} width={indicator.width} />
      )}
    </nav>
  );
}

function TabUnderline({ left, width }: { left: number; width: number }) {
  const line = useRef<HTMLSpanElement>(null);
  useSlidingLine(line, left, width);

  return (
    <span
      ref={line}
      aria-hidden
      data-slot="tab-indicator"
      className="pointer-events-none absolute bottom-0 h-[3px] origin-left rounded-full bg-primary"
    />
  );
}

function TabLink<T extends string>({
  tab,
  current,
  className,
  onIntent,
}: {
  tab: TabLink<T>;
  current: boolean;
  className: string;
  onIntent: ((id: T) => void) | undefined;
}) {
  const intent = useOpenIntent(onIntent && (() => onIntent(tab.id)));

  return (
    <Link
      to={tab.to}
      replace
      data-tab={tab.id}
      aria-current={current ? 'page' : undefined}
      className={className}
      {...intent}
    >
      <span data-tab-label>{tab.label}</span>
    </Link>
  );
}
