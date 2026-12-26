import { useState } from 'react';

import { NameAgentStep } from '@/components/features/onboarding/NameAgentStep';
import type { AgentPageData } from '@/lib/team-agent';
import { newAgentPage } from '@/mocks/world/team-agents';
import { AgentStage } from '@/stories/AgentStage';

// The screen after "Name your first team", and the page it leads to.
export function OnboardingStage() {
  const [page, setPage] = useState<AgentPageData | null>(null);

  if (page) {
    return <AgentStage at={page.agent.id} pages={[page]} state="data" />;
  }

  return (
    <NameAgentStep
      onBack={() => {}}
      onContinue={(draft) =>
        setPage({ ...newAgentPage(draft), needsHost: true })
      }
    />
  );
}
