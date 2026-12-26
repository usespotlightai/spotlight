import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import {
  MemoryRouter,
  Route,
  Routes,
  useNavigate,
  useParams,
} from 'react-router';

import { AgentPage } from '@/components/features/agents/AgentPage';
import { AgentPageSkeleton } from '@/components/features/agents/AgentPageSkeleton';
import { AgentSettings } from '@/components/features/agents/AgentSettings';
import { AgentsPage } from '@/components/features/agents/AgentsPage';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PageNotice } from '@/components/shared/PageNotice';
import { AppSidebar } from '@/components/shell/layout/AppSidebar';
import { DashboardLayout } from '@/components/shell/layout/DashboardLayout';
import { AppTabStrip } from '@/components/shell/tabs/AppTabStrip';
import { Toaster } from '@/components/ui/toast';
import type { AgentDraft } from '@/lib/agent-draft';
import type {
  AgentChange,
  AgentLine,
  AgentSettingsData,
  AgentTool,
} from '@/lib/agent-settings';
import type { Outgoing } from '@/lib/chat-input';
import { t } from '@/lib/i18n';
import {
  agentChatPath,
  agentPath,
  agentsPath,
  type AgentEntry,
  type AgentPageData,
  busy,
  NEW_CHAT,
  type TeamAgent,
} from '@/lib/team-agent';
import { PLATFORM_ID, SLUG, WORKSPACE } from '@/mocks/world';
import {
  AGENT_SETTINGS,
  NEW_AGENT_SETTINGS,
  TEAM_LINES,
  TEAM_TOOLS,
} from '@/mocks/world/agent-settings';
import { SAM } from '@/mocks/world/people';
import { newAgentPage } from '@/mocks/world/team-agents';

export type AgentStageProps = {
  // Where the app opens, below the Platform team's agents. Null is the Agents page.
  at: string | null;
  pages: readonly AgentPageData[];
  state: 'data' | 'loading' | 'error';
  // The agents of the Growth team. Without it, Platform is the only team.
  growth?: readonly TeamAgent[];
  // Who looks at the settings, and what they start with.
  admin?: boolean;
  settings?: AgentSettingsData;
  tools?: readonly AgentTool[];
  lines?: readonly AgentLine[];
};

const TAB = {
  id: 'agent',
  path: `/w/${SLUG}/team/${PLATFORM_ID}/agents`,
  title: 'Agents',
  back: [],
  forward: [],
};

const saidNow = (body: string): AgentEntry => ({
  id: `sent_${Date.now()}`,
  kind: 'person',
  at: new Date().toISOString(),
  person: SAM,
  body,
});

// Holds what is sent, as the control plane will once agents exist there.
type AgentStagePageProps = AgentStageProps & {
  inSettings?: boolean;
  takenNames: readonly string[];
  settingsOf: (agentId: string) => AgentSettingsData;
  onChange: (agentId: string, change: AgentChange) => void;
  onDelete: (agentId: string) => void;
  onWork: (agentId: string) => void;
};

function AgentStagePage({
  pages,
  state,
  admin = true,
  tools = TEAM_TOOLS,
  lines = TEAM_LINES,
  inSettings = false,
  takenNames,
  settingsOf,
  onChange,
  onDelete,
  onWork,
}: AgentStagePageProps) {
  const { teamId, agentId, chatId } = useParams();
  const team = WORKSPACE.teams.find((each) => each.id === teamId);
  const [sent, setSent] = useState<Record<string, readonly AgentEntry[]>>({});
  const [chats, setChats] = useState<Record<string, readonly string[]>>({});
  const navigate = useNavigate();
  const page = pages.find((each) => each.agent.id === agentId);

  if (state === 'loading') {
    return <AgentPageSkeleton />;
  }

  if (state === 'error' || !page || !team) {
    return (
      <PageNotice>
        <CouldNotLoad
          what={t('agents.loadErrorSubject')}
          retrying={false}
          onRetry={() => {}}
        />
      </PageNotice>
    );
  }

  const started = (chats[page.agent.id] ?? []).map((id) => ({
    id,
    title: sent[`${page.agent.id}/${id}`].at(0)?.body ?? id,
    entries: [],
  }));
  const hold = (where: string, { body }: Outgoing) =>
    setSent((was) => ({
      ...was,
      [where]: [...(was[where] ?? []), saidNow(body)],
    }));
  const send = (message: Outgoing) => {
    if (chatId !== NEW_CHAT) {
      hold(`${page.agent.id}/${chatId ?? ''}`, message);

      if (chatId === undefined) {
        onWork(page.agent.id);
      }

      return;
    }

    const id = `started_${started.length + 1}`;
    hold(`${page.agent.id}/${id}`, message);
    setChats((was) => ({
      ...was,
      [page.agent.id]: [...(was[page.agent.id] ?? []), id],
    }));
    void navigate(agentChatPath(SLUG, team.id, page.agent.id, id));
  };
  const withSent: AgentPageData = {
    ...page,
    entries: [...page.entries, ...(sent[`${page.agent.id}/`] ?? [])],
    threads: page.threads.map((thread) => ({
      ...thread,
      replies: [...thread.replies, ...(sent[thread.entryId] ?? [])],
    })),
    privateChats: [...page.privateChats, ...started].map((chat) => ({
      ...chat,
      entries: [
        ...chat.entries,
        ...(sent[`${page.agent.id}/${chat.id}`] ?? []),
      ],
    })),
  };

  return (
    <AgentPage
      slug={SLUG}
      team={team}
      data={withSent}
      chatId={chatId}
      settings={
        inSettings ? (
          <AgentSettings
            key={page.agent.id}
            agent={page.agent}
            settings={settingsOf(page.agent.id)}
            admin={admin}
            takenNames={takenNames.filter((name) => name !== page.agent.name)}
            tools={tools}
            lines={lines}
            onChange={(change) => onChange(page.agent.id, change)}
            onDelete={() => onDelete(page.agent.id)}
          />
        ) : undefined
      }
      onSend={send}
      onReply={(entryId, message) => hold(entryId, message)}
    />
  );
}

type Created = { readonly teamId: string; readonly page: AgentPageData };

function AgentApp(props: AgentStageProps) {
  const [created, setCreated] = useState<readonly Created[]>([]);
  const [changes, setChanges] = useState<Partial<Record<string, AgentChange>>>(
    {},
  );
  const [deleted, setDeleted] = useState<readonly string[]>([]);
  const [working, setWorking] = useState<readonly string[]>([]);
  const navigate = useNavigate();
  const changed = (agent: TeamAgent): TeamAgent => {
    const change = changes[agent.id];

    return {
      ...agent,
      ...(working.includes(agent.id) &&
        !busy(agent.mood) && { mood: 'thinking', doing: null }),
      name: change?.name ?? agent.name,
      role: change?.role ?? agent.role,
      look: change?.look ?? agent.look,
      ...(change?.paused === true && {
        paused: true,
        mood: 'asleep',
        doing: null,
      }),
    };
  };
  const kept = (agents: readonly TeamAgent[]) =>
    agents.filter((agent) => !deleted.includes(agent.id)).map(changed);
  const createdIn = (teamId: string) =>
    created
      .filter((each) => each.teamId === teamId)
      .map((each) => each.page.agent);
  const workspace = {
    ...WORKSPACE,
    teams: WORKSPACE.teams
      .filter((team) => team.id === PLATFORM_ID || props.growth !== undefined)
      .map((team) => ({
        ...team,
        agents: kept([
          ...(team.id === PLATFORM_ID
            ? props.pages.map((page) => page.agent)
            : (props.growth ?? [])),
          ...createdIn(team.id),
        ]),
      })),
  };
  const create = (teamId: string, draft: AgentDraft) => {
    const page = newAgentPage(draft);

    setCreated((was) => [...was, { teamId, page }]);
    void navigate(agentPath(SLUG, teamId, page.agent.id));
  };
  const pageShowing = (inSettings: boolean) => (
    <AgentStagePage
      {...props}
      pages={[...props.pages, ...created.map((each) => each.page)]
        .filter((each) => !deleted.includes(each.agent.id))
        .map((each) => ({ ...each, agent: changed(each.agent) }))}
      inSettings={inSettings}
      takenNames={workspace.teams.flatMap((team) =>
        team.agents.map((agent) => agent.name),
      )}
      settingsOf={(agentId) => ({
        ...(created.some((each) => each.page.agent.id === agentId)
          ? NEW_AGENT_SETTINGS
          : (props.settings ?? AGENT_SETTINGS)),
        ...changes[agentId],
      })}
      onChange={(agentId, change) =>
        setChanges((was) => ({
          ...was,
          [agentId]: { ...was[agentId], ...change },
        }))
      }
      onWork={(agentId) => setWorking((was) => [...was, agentId])}
      onDelete={(agentId) => {
        setDeleted((was) => [...was, agentId]);
        void navigate(agentsPath(SLUG));
      }}
    />
  );
  const page = pageShowing(false);

  return (
    <DashboardLayout
      sidebar={
        <AppSidebar
          slug={SLUG}
          workspace={workspace}
          inSettings={false}
          from={null}
          leftAt={null}
          onSearch={() => {}}
        />
      }
      tabs={
        <AppTabStrip
          tabs={[TAB]}
          activeId={TAB.id}
          splitId={null}
          canGoBack={false}
          canGoForward={false}
          onSelect={() => {}}
          onClose={() => {}}
          onOpen={() => {}}
          onBack={() => {}}
          onForward={() => {}}
        />
      }
    >
      <Routes>
        <Route
          path="/w/:slug/agents"
          element={
            <AgentsPage slug={SLUG} teams={workspace.teams} onCreate={create} />
          }
        />
        <Route path="/w/:slug/team/:teamId/agents/:agentId">
          <Route index element={page} />
          <Route path="chats/:chatId" element={page} />
          <Route path="settings" element={pageShowing(true)} />
        </Route>
      </Routes>
    </DashboardLayout>
  );
}

export function AgentStage(props: AgentStageProps) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );

  return (
    <QueryClientProvider client={client}>
      <Toaster>
        <MemoryRouter
          initialEntries={[
            props.at === null
              ? agentsPath(SLUG)
              : agentPath(SLUG, PLATFORM_ID, props.at),
          ]}
        >
          <AgentApp {...props} />
        </MemoryRouter>
      </Toaster>
    </QueryClientProvider>
  );
}
