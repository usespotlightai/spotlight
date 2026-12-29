import { ArrowLeft, X } from 'lucide-react';
import type { ReactNode } from 'react';

import { IconAction } from '@/components/shared/IconAction';
import { t } from '@/lib/i18n';

type AgentPanelHeaderProps = {
  title: string;
  // Names the way back, or null where leaving closes the panel.
  backTo: string | null;
  actions?: ReactNode;
  onLeave: () => void;
};

export function AgentPanelHeader({
  title,
  backTo,
  actions,
  onLeave,
}: AgentPanelHeaderProps) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-1.5 pr-3 pl-[11px] text-xs">
      <IconAction
        label={backTo ?? t('agents.agentPanel.close')}
        onClick={onLeave}
      >
        {backTo === null ? <X /> : <ArrowLeft />}
      </IconAction>
      <h2 className="min-w-0 flex-1 truncate font-medium text-foreground">
        {title}
      </h2>
      {actions}
    </div>
  );
}
