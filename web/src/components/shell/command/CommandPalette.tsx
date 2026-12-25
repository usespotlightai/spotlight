import { useState } from 'react';
import { useNavigate } from 'react-router';

import { ShortcutKeys } from '@/components/shared/shortcut/ShortcutKeys';
import { PaletteActionItem } from '@/components/shell/command/PaletteActionItem';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { useActiveCommands } from '@/hooks/useActiveCommands';
import { useCommandSections } from '@/hooks/useCommandSections';
import { paletteActions, shortcutFor } from '@/lib/commands/palette';
import {
  commandKeywords,
  commandMatch,
  type PalettePick,
  type PaletteSection,
} from '@/lib/commands/targets';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import type { Role } from '@/lib/role';
import { creatingState } from '@/lib/task-create';
import type { Team } from '@/lib/team';

type CommandPaletteProps = {
  slug: string;
  workspace: {
    readonly role: Role;
    readonly teams: readonly Team[];
  };
  open: boolean;
  pick?: PalettePick;
  onOpenChange: (open: boolean) => void;
};

const PLACEHOLDERS: Record<PaletteSection, string> = {
  Lines: t('shell.commandPalette.placeholder.lines'),
  Stations: t('shell.commandPalette.placeholder.stations'),
  Tasks: t('shell.commandPalette.placeholder.tasks'),
};

export function CommandPalette({
  slug,
  workspace,
  open,
  pick,
  onOpenChange,
}: CommandPaletteProps) {
  const section = pick?.section;
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    setSearch('');
  }
  const sections = useCommandSections(slug, workspace, open, search);
  const commands = useActiveCommands();
  const actions = section ? [] : paletteActions(commands);
  const doing = actions.filter((action) => !action.navigates);
  const going = actions.filter((action) => action.navigates);
  const shown = sections.filter(
    (each) => each.targets.length > 0 && (!section || each.section === section),
  );

  const close = () => onOpenChange(false);

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('shell.commandPalette.title')}
      description={t('shell.commandPalette.description')}
    >
      <Command filter={commandMatch}>
        <CommandInput
          value={search}
          onValueChange={setSearch}
          placeholder={
            pick?.creating
              ? t('shell.commandPalette.placeholder.createTask')
              : section
                ? PLACEHOLDERS[section]
                : t('shell.commandPalette.placeholder.all')
          }
        />
        <CommandList>
          <CommandEmpty>{t('shell.commandPalette.empty')}</CommandEmpty>

          {doing.length > 0 && (
            <CommandGroup heading={t('shell.commandPalette.actions')}>
              {doing.map((action) => (
                <PaletteActionItem
                  key={action.id}
                  action={action}
                  onRun={close}
                />
              ))}
            </CommandGroup>
          )}

          {shown.map((each) => (
            <CommandGroup key={each.heading} heading={each.heading}>
              {each.targets.map((target) => {
                const shortcut = shortcutFor(commands, target.to);

                return (
                  <CommandItem
                    key={target.id}
                    value={target.id}
                    keywords={commandKeywords(target)}
                    onSelect={() => {
                      close();
                      void navigate(
                        target.to,

                        pick?.creating ? { state: creatingState() } : undefined,
                      );
                    }}
                  >
                    <target.icon />
                    <span className="truncate">{target.label}</span>
                    {(nonEmpty(target.context) || shortcut !== null) && (
                      <span className="ml-auto flex shrink-0 items-center gap-3">
                        {nonEmpty(target.context) && (
                          <span className="text-muted-foreground text-xs">
                            {target.context}
                          </span>
                        )}
                        {shortcut && (
                          <ShortcutKeys id={shortcut} filled size="sm" />
                        )}
                      </span>
                    )}
                  </CommandItem>
                );
              })}
              {each.section === 'Navigation' &&
                going.map((action) => (
                  <PaletteActionItem
                    key={action.id}
                    action={action}
                    onRun={close}
                  />
                ))}
            </CommandGroup>
          ))}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
