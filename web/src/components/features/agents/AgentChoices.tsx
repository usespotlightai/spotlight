import { type ReactNode, useId } from 'react';

import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { Switch } from '@/components/ui/switch';

type Choice = {
  readonly id: string;
  readonly name: string;
  readonly leading?: ReactNode;
};

type AgentChoicesProps = {
  title: string;
  description?: string;
  choices: readonly Choice[];
  chosen: readonly string[];
  // Without it, only what is chosen shows.
  onChange?: (chosen: string[]) => void;
  // Shown where there is nothing to choose from.
  empty: string;
  // Shown where nothing is chosen and it cannot be changed.
  none: string;
};

export function AgentChoices({
  title,
  description,
  choices,
  chosen,
  onChange,
  empty,
  none,
}: AgentChoicesProps) {
  const id = useId();
  const on = new Set(chosen);
  const shown = onChange ? choices : choices.filter((each) => on.has(each.id));

  if (shown.length === 0) {
    return (
      <SettingsSection title={title} description={description}>
        <p className="px-4 py-3.5 text-muted-foreground text-sm">
          {choices.length === 0 ? empty : none}
        </p>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection title={title} description={description} listLabel={title}>
      {shown.map((choice) => (
        <li key={choice.id}>
          <SettingsRow
            label={choice.name}
            leading={choice.leading}
            htmlFor={onChange && `${id}-${choice.id}`}
          >
            {onChange && (
              <Switch
                id={`${id}-${choice.id}`}
                checked={on.has(choice.id)}
                onCheckedChange={(checked) =>
                  onChange(
                    choices
                      .map((each) => each.id)
                      .filter((each) =>
                        each === choice.id ? checked : on.has(each),
                      ),
                  )
                }
              />
            )}
          </SettingsRow>
        </li>
      ))}
    </SettingsSection>
  );
}
