import { ChevronsUpDown } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { ConnectionToolRuleResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

type Rule = ConnectionToolRuleResponseDto['rule'];

const RULES = [
  { value: 'allowed', label: t('integrations.toolRuleSelect.rule.allowed') },
  {
    value: 'needs-approval',
    label: t('integrations.toolRuleSelect.rule.needsApproval'),
  },
  { value: 'blocked', label: t('integrations.toolRuleSelect.rule.blocked') },
] as const;

type ToolRuleSelectProps = {
  tool: string;
  rule: Rule;
  disabled: boolean;
  onRule: (rule: Rule) => void;
};

export function ToolRuleSelect({
  tool,
  rule,
  disabled,
  onRule,
}: ToolRuleSelectProps) {
  const shown = RULES.find((each) => each.value === rule) ?? RULES[0];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('integrations.toolRuleSelect.label', { tool })}
        disabled={disabled}
        className="flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2 text-foreground text-sm outline-none transition-colors hover:bg-accent disabled:opacity-50 data-[popup-open]:bg-accent"
      >
        {shown.label}
        <ChevronsUpDown
          className="size-3 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" sideOffset={6} className="min-w-36">
        <DropdownMenuRadioGroup
          value={shown.value}
          onValueChange={(next) => {
            const picked = RULES.find((each) => each.value === next);

            if (picked) {
              onRule(picked.value);
            }
          }}
        >
          {RULES.map((each) => (
            <DropdownMenuRadioItem key={each.value} value={each.value}>
              {each.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
