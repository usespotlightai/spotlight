import { Fragment } from 'react';

import { AgentConfigRow } from '@/components/features/insights/changes/AgentConfigRow';
import { CollapsibleRows } from '@/components/shared/nested-table/CollapsibleRows';
import { NestedGroupRow } from '@/components/shared/nested-table/NestedGroupRow';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { useCollapsibles } from '@/hooks/useCollapsibles';
import type { HarnessResponseDto } from '@/lib/api';
import { formatHarness } from '@/lib/harness-name';
import { t } from '@/lib/i18n';
import {
  type AgentConfigOutcome,
  AGENT_CONFIG_HEADINGS,
  agentConfigKey,
  harnessGroupsOf,
  type OutcomeMeasure,
} from '@/lib/insights-changes';

type AgentConfigTableProps = {
  agentConfigs: readonly AgentConfigOutcome[];
  measure: OutcomeMeasure;
  harnesses: readonly HarnessResponseDto[] | undefined;
};

export function AgentConfigTable({
  agentConfigs,
  measure,
  harnesses,
}: AgentConfigTableProps) {
  const collapsibles = useCollapsibles();

  return (
    <NestedTable
      label={t('insights.agentConfigTable.harnessModelEffortAndProfile')}
      headings={AGENT_CONFIG_HEADINGS}
    >
      {harnessGroupsOf(agentConfigs).map((group) => {
        const name = formatHarness(harnesses, group.harness);
        const open = collapsibles.isOpen(group.harness);

        return (
          <Fragment key={group.harness}>
            <NestedGroupRow
              label={name}
              open={open}
              depth={0}
              onToggle={() => collapsibles.toggle(group.harness)}
            >
              <span className="font-medium text-foreground">{name}</span>
            </NestedGroupRow>
            <CollapsibleRows open={open}>
              {group.agentConfigs.map((agentConfig) => (
                <AgentConfigRow
                  key={agentConfigKey(agentConfig)}
                  agentConfig={agentConfig}
                  measure={measure}
                />
              ))}
            </CollapsibleRows>
          </Fragment>
        );
      })}
    </NestedTable>
  );
}
