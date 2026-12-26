import type { AgentDraft } from '@/lib/agent-draft';
import type {
  AgentArtifact,
  AgentEntry,
  AgentPageData,
  TeamAgent,
} from '@/lib/team-agent';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import { MAYA, PRIYA, SAM, TOM } from '@/mocks/world/people';

export const JUNO: TeamAgent = {
  id: 'juno',
  name: 'Juno',
  role: 'Keeps CI green',
  look: { shape: 'flower', color: '#F19D3A' },
  mood: 'working',
  doing: 'Reading last night’s failed builds',
};

const MILO: TeamAgent = {
  id: 'milo',
  name: 'Milo',
  role: 'Looks after dependencies',
  look: { shape: 'diamond', color: '#E94045' },
  mood: 'waiting',
  doing: null,
};

const PIP: TeamAgent = {
  id: 'pip',
  name: 'Pip',
  role: 'Writes the release notes',
  look: { shape: 'star', color: '#3C82F5' },
  mood: 'asleep',
  doing: null,
};

export const TEAM_AGENTS = [JUNO, MILO, PIP];

// The last two show only on the Agents page, unless one of them needs someone.
export const GROWTH_AGENTS: readonly TeamAgent[] = [
  {
    id: 'nova',
    name: 'Nova',
    role: 'Watches the sign-up flow',
    look: { shape: 'clover', color: '#639922' },
    mood: 'idle',
    doing: null,
  },
  {
    id: 'otto',
    name: 'Otto',
    role: 'Runs the experiments',
    look: { shape: 'square', color: '#1D9E75' },
    mood: 'thinking',
    doing: null,
  },
  {
    id: 'remy',
    name: 'Remy',
    role: 'Keeps the emails correct',
    look: { shape: 'flower', color: '#7F77DD' },
    mood: 'asleep',
    doing: null,
  },
  {
    id: 'wren',
    name: 'Wren',
    role: 'Answers support questions',
    look: { shape: 'star', color: '#D4537E' },
    mood: 'idle',
    doing: null,
  },
];

const FLAKY_TESTS: AgentArtifact = {
  id: 'artifact_flaky',
  title: 'Flaky tests this month',
  versions: [
    {
      version: 3,
      at: hoursAgo(2),
      body: `## Summary

Four tests caused 31 of the 38 red builds this month.

| Test | Cause | # |
| --- | --- | --- |
| \`webhook retries back off\` | Waits on the real clock | 14 |
| \`login keeps the return path\` | Shares a user with another test | 9 |
| \`export streams large files\` | Runs out of memory | 5 |
| \`board keeps its order\` | Two writes in the same millisecond | 3 |

## What I did

- Opened a task for each of the first two.
- Asked Tom about the export runner’s memory.

## What is left

The board test needs a decision: sort by position only, or by position and then id.`,
    },
    {
      version: 2,
      at: daysAgo(3),
      body: `## Summary

Three tests caused 22 of the 27 red builds this month.`,
    },
    {
      version: 1,
      at: daysAgo(9),
      body: `## Summary

Two tests fail more often than the others. I am still counting.`,
    },
  ],
};

const BUILD_TIMES: AgentArtifact = {
  id: 'artifact_build_times',
  title: 'Where build time goes',
  versions: [
    {
      version: 1,
      at: daysAgo(6),
      body: `## Summary

A build takes 11 minutes. Installing packages takes 4 of them, and most of that can be cached.`,
    },
  ],
};

const JUNO_ENTRIES: readonly AgentEntry[] = [
  {
    id: 'juno_1',
    kind: 'person',
    at: hoursAgo(28),
    person: MAYA,
    body: 'The main branch was red three times this week. Can you find out why?',
  },
  {
    id: 'juno_2',
    kind: 'agent',
    at: hoursAgo(27.8),
    agent: JUNO,
    body: 'Two tests cause most of it: one waits on the real clock, the other shares a user with another test. I made a task for each.',
    tasks: [
      {
        id: 'task_clock',
        title: 'Give the webhook retry test a fake clock',
        station: 'Done',
        progress: 1,
      },
      {
        id: 'task_user',
        title: 'Give the login test a user of its own',
        station: 'Review',
        progress: 0.75,
      },
    ],
  },
  {
    id: 'juno_3',
    kind: 'happened',
    at: hoursAgo(3),
    body: 'Give the webhook retry test a fake clock was merged',
  },
  {
    id: 'juno_4',
    kind: 'agent',
    at: hoursAgo(2.9),
    agent: JUNO,
    body: 'That one is merged, and the last 12 builds were green. I also wrote down every flaky test of this month, so we can pick the next one together.',
    artifactId: FLAKY_TESTS.id,
  },
  {
    id: 'juno_5',
    kind: 'person',
    at: hoursAgo(1),
    person: SAM,
    body: 'Nice. Have a look at last night’s failures too, please.',
  },
];

const JUNO_PAGE: AgentPageData = {
  agent: JUNO,
  entries: JUNO_ENTRIES,
  artifacts: [FLAKY_TESTS, BUILD_TIMES],
  threads: [
    {
      entryId: 'juno_4',
      title: 'Which flaky test is next?',
      replies: [
        {
          id: 'juno_4_1',
          kind: 'person',
          at: hoursAgo(2.5),
          person: TOM,
          body: 'The export one, please. It blocks my release.',
        },
        {
          id: 'juno_4_2',
          kind: 'agent',
          at: hoursAgo(2.4),
          agent: JUNO,
          body: 'It runs out of memory at 2 GB. Can I give that runner 4 GB, or should I make the test smaller?',
        },
        {
          id: 'juno_4_3',
          kind: 'person',
          at: hoursAgo(2.2),
          person: TOM,
          body: 'Make the test smaller.',
        },
      ],
    },
  ],
  privateChats: [
    {
      id: 'private_1',
      title: 'Explain our build cache',
      entries: [
        {
          id: 'private_1_1',
          kind: 'person',
          at: hoursAgo(5),
          person: SAM,
          body: 'I never understood our build cache. Can you explain it simply?',
        },
        {
          id: 'private_1_2',
          kind: 'agent',
          at: hoursAgo(4.9),
          agent: JUNO,
          body: 'Each step saves its result under a key made from its input files. If none of those files changed, the next build takes the saved result and skips the step.',
        },
      ],
    },
  ],
  plans: [
    {
      id: 'plan_1',
      title: 'Check the export runner',
      when: 'in 3h',
      repeats: false,
    },
    {
      id: 'plan_2',
      title: 'Read the nightly builds',
      when: 'Daily, 07:00',
      repeats: true,
    },
  ],
};

const MILO_PAGE: AgentPageData = {
  agent: MILO,
  entries: [
    {
      id: 'milo_1',
      kind: 'agent',
      at: hoursAgo(6),
      agent: MILO,
      body: 'React 20 is out. Our code is ready, but `react-dates` does not support it and has had no release for two years.\n\nShould I replace it with our own date picker, or wait with the update?',
    },
  ],
  artifacts: [],
  threads: [],
  privateChats: [],
  plans: [
    {
      id: 'plan_milo',
      title: 'Look for new versions',
      when: 'Mondays, 08:00',
      repeats: true,
    },
  ],
};

const PIP_PAGE: AgentPageData = {
  agent: PIP,
  entries: [],
  artifacts: [],
  threads: [],
  privateChats: [],
  plans: [],
};

const SECOND_AGENT: readonly AgentEntry[] = [
  ...JUNO_ENTRIES.slice(0, 4),
  {
    id: 'both_1',
    kind: 'person',
    at: hoursAgo(1),
    person: PRIYA,
    body: '@Milo, does the new test runner fix the clock problem for all of them?',
  },
  {
    id: 'both_2',
    kind: 'agent',
    at: hoursAgo(0.9),
    agent: MILO,
    body: 'Yes, from version 5. I can update it once Juno’s second task is merged, so we do not touch the same files.',
  },
  {
    id: 'both_3',
    kind: 'agent',
    at: hoursAgo(0.8),
    agent: JUNO,
    body: 'Good. I will tell you when it is.',
  },
];

export const JUNO_WITH_MILO: AgentPageData = {
  ...JUNO_PAGE,
  agent: { ...JUNO, mood: 'idle', doing: null },
  entries: SECOND_AGENT,
};

export const AGENT_PAGES: readonly AgentPageData[] = [
  JUNO_PAGE,
  MILO_PAGE,
  PIP_PAGE,
];

export const newAgentPage = (draft: AgentDraft): AgentPageData => ({
  agent: { ...draft, id: draft.name.toLowerCase(), mood: 'idle', doing: null },
  entries: [],
  artifacts: [],
  threads: [],
  privateChats: [],
  plans: [],
});

const FIRST_AGENT = newAgentPage({
  name: JUNO.name,
  role: '',
  look: JUNO.look,
});

// What it writes by itself once its team has connected a host.
export const FIRST_MESSAGE: AgentPageData = {
  ...FIRST_AGENT,
  entries: [
    {
      id: 'first_1',
      kind: 'agent',
      at: hoursAgo(0),
      agent: FIRST_AGENT.agent,
      body: 'Hi, I am Juno. I can answer questions about your code, make tasks and follow them until they are merged.\n\nWhat are you working on this week?',
    },
  ],
};
