import { enabledIntegrations } from '@work/domain/services/enabled-integrations';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';

const NAMED = new Intl.ListFormat('en', { type: 'conjunction' });

// How a run learns which integration tools it has. It looks each one up when it needs it.
export const IntegrationToolsBriefing = {
  section(
    given: 'Your station enables' | 'Your team gave you',
    described: readonly DeclaredTool[],
  ): string | null {
    const integrations = enabledIntegrations(described);

    return integrations.length > 0
      ? [
          '## Tools',
          `${given} tools from ${NAMED.format(integrations.map((each) => `${each.name} (${each.tools})`))}. Find the one you need with \`spotlight tools search "<words>"\`, read what it takes with \`spotlight tools describe <tool>\`, then call it with \`spotlight tools call <tool>\`. Every tool answers in JSON.`,
        ].join('\n\n')
      : null;
  },
};
