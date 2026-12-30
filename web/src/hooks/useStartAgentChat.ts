import { useAgentSettings } from '@/hooks/api/useAgentSettings';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { useLines } from '@/hooks/api/useLines';
import { useStartChat } from '@/hooks/api/useStartChat';
import { useAgentNeedsRunner } from '@/hooks/useAgentNeedsRunner';
import type { Outgoing } from '@/lib/chat-input';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type StartAgentChat = {
  readonly pending: boolean;
  // Why nothing can be sent yet, or null.
  readonly locked: string | null;
  readonly start: (
    message: Outgoing,
    done: {
      onSuccess: (chat: { readonly id: string }) => void;
      onError: (error: unknown) => void;
    },
  ) => void;
};

/** Starts a private chat with a named agent, with its own model and repositories. */
export function useStartAgentChat(
  slug: string,
  teamId: string,
  agentId: string,
  name: string,
): StartAgentChat {
  const starting = useStartChat();
  const needsRunner = useAgentNeedsRunner(slug, name);
  const settings = useAgentSettings(agentId);
  const harnesses = useHarnesses();
  const lines = useLines(teamId);
  // An agent whose team did not choose one yet works with the first that is there.
  const harness = settings.data?.harness ?? harnesses.data?.at(0)?.id;
  const repositories = settings.data?.repositories ?? [
    ...new Set(
      (lines.data ?? []).flatMap((line) =>
        line.repositories.map((each) => each.fullName),
      ),
    ),
  ];
  const known =
    settings.data &&
    harnesses.data &&
    (settings.data.repositories !== null || lines.data !== undefined);
  const lost = [settings, harnesses, lines].some((query) => query.isError);

  return {
    pending: starting.isPending,
    locked: known
      ? nonEmpty(harness)
        ? null
        : needsRunner
      : lost
        ? t('agents.newChat.loadError')
        : t('agents.newChat.loading'),
    start: ({ body, attachments, traces, targetStation }, done) =>
      starting.mutate(
        {
          teamId,
          agentId,
          harness: harness ?? '',
          model: null,
          effort: null,
          repositories: [...repositories],
          body,
          attachments,
          traces,
          ...(nonEmpty(targetStation) && { targetStation }),
        },
        done,
      ),
  };
}
