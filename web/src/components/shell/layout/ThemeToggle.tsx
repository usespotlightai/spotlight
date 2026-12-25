import { Menu } from '@base-ui/react/menu';
import { type LucideIcon, Monitor, Moon, Sun } from 'lucide-react';

import { DropdownMenuRadioGroup } from '@/components/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { isTheme, type Theme } from '@/hooks/useTheme';
import { t } from '@/lib/i18n';

const OPTIONS: { value: Theme; label: string; Icon: LucideIcon }[] = [
  { value: 'light', label: t('shell.themeToggle.light'), Icon: Sun },
  { value: 'dark', label: t('shell.themeToggle.dark'), Icon: Moon },
  { value: 'system', label: t('shell.themeToggle.system'), Icon: Monitor },
];

function ThemeChoice({ value, label, Icon }: (typeof OPTIONS)[number]) {
  return (
    <Tooltip>
      <TooltipTrigger
        iconOnly
        render={
          <Menu.RadioItem
            value={value}
            aria-label={label}
            closeOnClick={false}
            className="relative flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring data-[checked]:text-foreground"
          />
        }
      >
        <Icon className="size-3.5" aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

type ThemeToggleProps = {
  theme: Theme;
  onChange: (theme: Theme) => void;
};

/**
 * The themes are items of the menu that holds them, so the arrow keys move
 * through the menu and one Escape closes it.
 */
export function ThemeToggle({ theme, onChange }: ThemeToggleProps) {
  const selectedIndex = OPTIONS.findIndex(({ value }) => value === theme);

  return (
    <div className="flex items-center justify-between gap-4 px-2 py-1 text-sm">
      <span id="theme-toggle-label">{t('shell.themeToggle.theme')}</span>

      <DropdownMenuRadioGroup
        aria-labelledby="theme-toggle-label"
        value={theme}
        onValueChange={(next) => {
          if (isTheme(next)) {
            onChange(next);
          }
        }}
        className="relative flex items-center gap-1 rounded-lg bg-border/50 p-0.5"
      >
        <span
          aria-hidden
          className="pointer-events-none absolute top-0.5 left-0.5 size-6 rounded-md bg-card shadow-sm transition-transform duration-200 ease-out motion-reduce:transition-none"
          style={{ transform: `translateX(${selectedIndex * 1.75}rem)` }}
        />
        {OPTIONS.map((option) => (
          <ThemeChoice key={option.value} {...option} />
        ))}
      </DropdownMenuRadioGroup>
    </div>
  );
}
