import { useAgentsOfTeam } from '@/hooks/api/useAgents';
import type { Mention } from '@/lib/mention';

type Audience = {
  readonly slug: string | undefined;
  readonly teamId: string | undefined;
};

/** Who a message on a task or in the inbox can name with an @. A chat with an agent reaches only that agent. */
export function useMentions({ slug, teamId }: Audience): readonly Mention[] {
  return useAgentsOfTeam(slug, teamId).map(({ id, name, look }) => ({
    kind: 'agent',
    id,
    name,
    look,
  }));
}
