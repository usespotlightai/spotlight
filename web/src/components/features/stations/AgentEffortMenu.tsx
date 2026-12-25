import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { capitalized, chosen, DEFAULT_CHOICE } from '@/lib/agent-choice';
import { t } from '@/lib/i18n';

type AgentEffortMenuProps = {
  efforts: readonly string[];
  effort: string;
  onEffort?: (effort: string) => void;
};

export function AgentEffortMenu({
  efforts,
  effort,
  onEffort,
}: AgentEffortMenuProps) {
  if (efforts.length === 0) {
    return null;
  }

  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <span className="flex-1">{t('stations.agentEffortMenu.effort')}</span>
          <span className="text-muted-foreground">
            {effort
              ? capitalized(effort)
              : t('stations.agentEffortMenu.default')}
          </span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-44">
          <DropdownMenuRadioGroup
            value={effort || DEFAULT_CHOICE}
            onValueChange={(next) => onEffort?.(chosen(next))}
          >
            <DropdownMenuRadioItem closeOnClick={false} value={DEFAULT_CHOICE}>
              {t('stations.agentEffortMenu.default')}
            </DropdownMenuRadioItem>
            {efforts.map((each) => (
              <DropdownMenuRadioItem
                closeOnClick={false}
                key={each}
                value={each}
              >
                {capitalized(each)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
    </>
  );
}
