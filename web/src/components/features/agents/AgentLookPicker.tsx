import { type ReactNode, useState } from 'react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import {
  AGENT_COLORS,
  AGENT_SHAPES,
  type AgentLook,
  type AgentShape,
  COLOR_WORDS,
  SHAPE_WORDS,
} from '@/lib/agent-avatar';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type LookChoiceProps = {
  group: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  onChoose: () => void;
  onPoint?: (pointed: boolean) => void;
  className?: string;
  children: ReactNode;
};

function LookChoice({
  group,
  label,
  checked,
  disabled,
  onChoose,
  onPoint,
  className,
  children,
}: LookChoiceProps) {
  return (
    <label
      title={label}
      onPointerEnter={(event) => onPoint?.(event.pointerType === 'mouse')}
      onPointerLeave={() => onPoint?.(false)}
      className={cn(
        'flex flex-1 cursor-pointer items-center justify-center rounded-md has-[:disabled]:cursor-default',
        className,
      )}
    >
      <input
        type="radio"
        name={group}
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={onChoose}
        className="peer sr-only"
      />
      {children}
    </label>
  );
}

type AgentLookPickerProps = {
  // Tells two pickers on one page apart.
  id: string;
  look: AgentLook;
  disabled?: boolean;
  onChange: (look: AgentLook) => void;
};

export function AgentLookPicker({
  id,
  look,
  disabled = false,
  onChange,
}: AgentLookPickerProps) {
  const [pointed, setPointed] = useState<AgentShape | null>(null);

  return (
    <div className="flex flex-col gap-1">
      <fieldset
        aria-label={t('agents.agentLookPicker.shape')}
        className="relative flex min-w-0 gap-1"
      >
        {AGENT_SHAPES.map((shape) => (
          <LookChoice
            key={shape}
            group={`${id}-shape`}
            label={SHAPE_WORDS[shape]}
            checked={shape === look.shape}
            disabled={disabled}
            onChoose={() => onChange({ ...look, shape })}
            onPoint={(on) => setPointed(on ? shape : null)}
            className="h-11 transition-colors hover:bg-foreground/[0.04] has-[:checked]:bg-foreground/[0.08] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <AgentAvatar
              look={{ shape, color: look.color }}
              still={disabled || shape !== pointed}
              greeting={shape === pointed}
              className="size-7"
            />
          </LookChoice>
        ))}
      </fieldset>

      <fieldset
        aria-label={t('agents.agentLookPicker.color')}
        className="relative flex min-w-0"
      >
        {AGENT_COLORS.map((color) => (
          <LookChoice
            key={color}
            group={`${id}-color`}
            label={COLOR_WORDS[color]}
            checked={color === look.color}
            disabled={disabled}
            onChoose={() => onChange({ ...look, color })}
            className="h-8 pointer-coarse:h-11"
          >
            <span
              aria-hidden
              className="size-4 rounded-full outline-foreground/60 outline-offset-2 transition-transform hover:scale-110 peer-checked:outline-2 peer-focus-visible:outline-2 peer-focus-visible:outline-ring motion-reduce:transition-none"
              style={{ backgroundColor: color }}
            />
          </LookChoice>
        ))}
      </fieldset>
    </div>
  );
}
