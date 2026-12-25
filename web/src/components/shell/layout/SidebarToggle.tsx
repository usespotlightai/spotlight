import type { Ref } from 'react';

import { ShortcutHint } from '@/components/shared/shortcut/ShortcutHint';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useActiveCommand } from '@/hooks/useActiveCommand';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type SidebarToggleProps = {
  ref?: Ref<HTMLButtonElement>;
  collapsed: boolean;
  peeking?: boolean;
  controls: string;
  disabled?: boolean;
  onToggle: () => void;
};

const panelClass = (collapsed: boolean, peeking: boolean) => {
  if (!collapsed) {
    return 'group-hover/button:translate-x-[0.75px] group-hover/button:scale-x-[0.278] group-hover/button:scale-y-[0.818]';
  }

  return (
    !peeking &&
    'translate-x-[0.75px] scale-x-[0.278] scale-y-[0.818] group-hover/button:translate-x-0 group-hover/button:scale-100'
  );
};

export function SidebarToggle({
  ref,
  collapsed,
  peeking = false,
  controls,
  disabled,
  onToggle,
}: SidebarToggleProps) {
  const label = collapsed
    ? t('shell.sidebarToggle.expandSidebar')
    : t('shell.sidebarToggle.collapseSidebar');
  const command = useActiveCommand({ id: 'sidebar.toggle' });
  const button = (
    <Button
      ref={ref}
      variant="ghost"
      size="icon-md"
      aria-label={label}
      aria-expanded={!collapsed}
      aria-controls={controls}
      disabled={disabled}
      onClick={onToggle}
      className="size-(--sidebar-toggle-size) shrink-0 text-muted-foreground hover:bg-transparent hover:text-foreground active:not-aria-[haspopup]:translate-y-0 aria-expanded:bg-transparent aria-expanded:text-muted-foreground aria-expanded:hover:text-foreground dark:hover:bg-transparent"
    >
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        aria-hidden
        className="size-4"
      >
        <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="2.75" />
        <rect
          x="3.375"
          y="3.875"
          width="4.5"
          height="8.25"
          rx="1.625"
          fill="currentColor"
          stroke="none"
          className={cn(
            'origin-left transition-transform duration-200 ease-spring [transform-box:fill-box] motion-reduce:transition-none',
            panelClass(collapsed, peeking),
          )}
        />
      </svg>
    </Button>
  );

  if (!command || disabled) {
    return button;
  }

  return (
    <Tooltip>
      <TooltipTrigger iconOnly render={button} />
      <TooltipContent>
        <ShortcutHint id="sidebar.toggle">{label}</ShortcutHint>
      </TooltipContent>
    </Tooltip>
  );
}
