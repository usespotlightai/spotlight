import type { PaneConfig } from '@/components/shared/SidePane';
import { t } from '@/lib/i18n';

// One width for all it shows, so going to an artifact and back moves nothing.
export const AGENT_PANE: PaneConfig = {
  storageKey: 'spotlight.agent-panel-width',
  min: 320,
  max: 960,
  initial: 360,
  label: t('agents.agentPanel.resize'),
};

// The space around the card also keeps its shadow from being cut off.
export const PANEL_ROOM = 'flex flex-col py-2 pr-2 pl-3';
