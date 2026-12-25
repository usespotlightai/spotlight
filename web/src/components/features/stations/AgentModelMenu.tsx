import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { chosen, DEFAULT_CHOICE } from '@/lib/agent-choice';
import type { HarnessModelResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

type AgentModelMenuProps = {
  models: readonly HarnessModelResponseDto[];
  model: string;
  onModel?: (model: string) => void;
};

export function AgentModelMenu({
  models,
  model,
  onModel,
}: AgentModelMenuProps) {
  const modelName = models.find((each) => each.id === model)?.name;

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={models.length === 0}>
        <span className="flex-1">{t('stations.agentModelMenu.model')}</span>
        <span className="truncate text-muted-foreground">
          {modelName ?? t('stations.agentModelMenu.default')}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-52">
        <DropdownMenuRadioGroup
          value={model || DEFAULT_CHOICE}
          onValueChange={(next) => onModel?.(chosen(next))}
        >
          <DropdownMenuRadioItem closeOnClick={false} value={DEFAULT_CHOICE}>
            {t('stations.agentModelMenu.default')}
          </DropdownMenuRadioItem>
          {models.map((each) => (
            <DropdownMenuRadioItem
              closeOnClick={false}
              key={each.id}
              value={each.id}
            >
              <span className="truncate">{each.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
