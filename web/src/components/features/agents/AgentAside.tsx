import {
  File,
  Lock,
  MessageSquare,
  MessagesSquare,
  Plus,
  Repeat,
  Settings2,
  Timer,
} from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { PaneSection } from '@/components/shared/PaneSection';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { ScrollArea } from '@/components/ui/scroll-area';
import { panelSearch } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import { since } from '@/lib/since';
import {
  agentChatPath,
  type AgentPageData,
  agentPath,
  agentSettingsPath,
  doingOf,
  NEW_CHAT,
} from '@/lib/team-agent';
import { cn } from '@/lib/utils';

const ROW =
  '-mx-2 flex h-7 items-center gap-2 rounded-md px-2 text-sm pointer-coarse:h-10';

type Icon = ComponentType<{ className?: string }>;

type AsideLinkProps = {
  to: string | { search: string };
  icon: Icon;
  current?: boolean;
  trailing?: ReactNode;
  children: ReactNode;
};

function AsideLink({
  to,
  icon: Icon,
  current = false,
  trailing,
  children,
}: AsideLinkProps) {
  return (
    <li>
      <TrailLink
        to={to}
        aria-current={current ? 'page' : undefined}
        className={cn(
          ROW,
          'text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
          current && 'bg-accent font-medium text-foreground',
        )}
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{children}</span>
        {trailing !== undefined && (
          <span className="shrink-0 font-normal text-muted-foreground text-xs">
            {trailing}
          </span>
        )}
      </TrailLink>
    </li>
  );
}

type AgentAsideProps = {
  slug: string;
  teamId: string;
  data: AgentPageData;
  chatId: string | null;
  inSettings: boolean;
  // Whether it lies over the conversation, so what it opens leads back to it.
  over: boolean;
};

export function AgentAside({
  slug,
  teamId,
  data,
  chatId,
  inSettings,
  over,
}: AgentAsideProps) {
  const { agent, artifacts, threads, privateChats, plans } = data;

  return (
    <ScrollArea
      className="min-h-0 flex-1"
      contentClassName="flex flex-col gap-6 px-5 pt-5 pb-6"
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <AgentAvatar look={agent.look} mood={agent.mood} className="size-20" />
        <div className="flex flex-col gap-0.5">
          <h2 className="font-medium text-base text-foreground">
            {agent.name}
          </h2>
          {agent.role !== '' && (
            <p className="text-muted-foreground text-sm">{agent.role}</p>
          )}
        </div>
        <p
          title={doingOf(agent)}
          className="max-w-full truncate rounded-full bg-muted px-2.5 py-1 text-foreground text-xs"
        >
          {doingOf(agent)}
        </p>
      </div>

      <ul className="flex flex-col gap-0.5">
        <AsideLink
          to={agentPath(slug, teamId, agent.id)}
          icon={MessagesSquare}
          current={chatId === null && !inSettings}
        >
          {t('agents.agentAside.teamConversation')}
        </AsideLink>
        <AsideLink
          to={agentSettingsPath(slug, teamId, agent.id)}
          icon={Settings2}
          current={inSettings}
        >
          {t('agents.agentAside.settings')}
        </AsideLink>
      </ul>

      <PaneSection
        title={t('agents.agentAside.privateChats')}
        className="gap-1"
      >
        <ul className="flex flex-col gap-0.5">
          {privateChats.map((chat) => (
            <AsideLink
              key={chat.id}
              to={agentChatPath(slug, teamId, agent.id, chat.id)}
              icon={Lock}
              current={chatId === chat.id}
            >
              {chat.title}
            </AsideLink>
          ))}
          <AsideLink
            to={agentChatPath(slug, teamId, agent.id, NEW_CHAT)}
            icon={Plus}
            current={chatId === NEW_CHAT}
          >
            {t('agents.agentAside.newChat')}
          </AsideLink>
        </ul>
      </PaneSection>

      <PaneSection title={t('agents.agentAside.artifacts')} className="gap-1">
        {artifacts.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t('agents.agentAside.noArtifacts')}
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {artifacts.map((artifact) => (
              <AsideLink
                key={artifact.id}
                to={{
                  search: panelSearch({ about: over, artifact: artifact.id }),
                }}
                icon={File}
                trailing={since(artifact.versions[0].publishedAt)}
              >
                {artifact.title}
              </AsideLink>
            ))}
          </ul>
        )}
      </PaneSection>

      {threads.length > 0 && (
        <PaneSection title={t('agents.agentAside.threads')} className="gap-1">
          <ul className="flex flex-col gap-0.5">
            {threads.map((thread) => (
              <AsideLink
                key={thread.entryId}
                to={`${agentPath(slug, teamId, agent.id)}${panelSearch({ about: over, thread: thread.entryId })}`}
                icon={MessageSquare}
                trailing={thread.replies.length}
              >
                {thread.title}
              </AsideLink>
            ))}
          </ul>
        </PaneSection>
      )}

      <PaneSection title={t('agents.agentAside.next')} className="gap-1">
        {plans.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t('agents.agentAside.noPlans')}
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {plans.map((plan) => {
              const Icon = plan.repeats ? Repeat : Timer;

              return (
                <li
                  key={plan.id}
                  className="flex gap-2 py-1 text-muted-foreground"
                >
                  <Icon aria-hidden className="mt-[3px] size-3.5 shrink-0" />
                  <div className="flex min-w-0 flex-col">
                    <span className="text-sm">{plan.title}</span>
                    <span className="text-xs">{plan.when}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </PaneSection>
    </ScrollArea>
  );
}
