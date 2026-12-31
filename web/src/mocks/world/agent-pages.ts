import type {
  AgentPresenceResponseDto,
  AgentSettingsResponseDto,
  ChatMessageResponseDto,
  ChatResponseDto,
  NotebookResponseDto,
  PlannedRoutineResponseDto,
  TeamAgentResponseDto,
} from '@/lib/api';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import { GROWTH_ID, perWorld, PLATFORM_ID, world } from '@/mocks/world';
import { agentStore, teamAgent } from '@/mocks/world/agents';
import { MAYA, PRIYA, SAM, TOM } from '@/mocks/world/people';
import {
  type ChatRecord,
  chatTurn,
  messageBy,
  proposalAt,
  teamChats,
} from '@/mocks/world/team-chats';

type AgentPages = {
  presence: Partial<Record<string, Partial<AgentPresenceResponseDto>>>;
  settings: Partial<Record<string, Partial<AgentSettingsResponseDto>>>;
  spent: Partial<Record<string, number>>;
  // Oldest first.
  notebooks: Partial<Record<string, NotebookResponseDto[]>>;
  routines: Partial<Record<string, PlannedRoutineResponseDto[]>>;
};

export const agentPages = perWorld((): AgentPages => ({
  presence: {},
  settings: {},
  spent: {},
  notebooks: {},
  routines: {},
}));

const PROMPT = `Keep the main branch green.

Read the failed builds every morning. When a test fails for a reason that is not in the change, make a task for it.

Do not turn a test off. Ask first when a fix changes how the product works.`;

export const settingsOf = (
  agent: TeamAgentResponseDto,
): AgentSettingsResponseDto => ({
  ...agent,
  prompt: '',
  harness: 'claude-code',
  model: null,
  effort: null,
  repositories: null,
  tools: [],
  tasks: { lines: [], file: 'propose', maxOpen: 5 },
  monthlyCeiling: 50,
  routines: [],
  rights: {
    describes: agent.managedBy === 'app',
    limits: agent.managedBy === 'app',
    pauses: true,
  },
  ...agentPages().settings[agent.id],
});

export const chatWith = (
  agentId: string,
  over: Partial<ChatResponseDto>,
  journals: ChatRecord['journals'] = [],
): ChatRecord => {
  const messages = over.messages ?? [];
  const createdAt = messages.at(0)?.at ?? hoursAgo(1);

  return {
    chat: {
      id: `chat_${agentId}`,
      title: 'Team chat',
      scope: 'main',
      agentId,
      startedFrom: null,
      harness: 'claude-code',
      model: null,
      effort: null,
      repositories: [],
      targetStation: null,
      createdAt,
      updatedAt: messages.at(-1)?.at ?? createdAt,
      progress: null,
      waiting: null,
      waitingForYou: false,
      unread: false,
      runId: null,
      runPurpose: 'answering',
      messages,
      ...over,
    },
    journals,
  };
};

const said = (
  author: ChatMessageResponseDto['author'],
  position: number,
  hours: number,
  body: string,
  runId: string | null,
): ChatMessageResponseDto => ({
  ...messageBy(author, position, body, hoursAgo(hours)),
  takenUpBy: runId,
});

const event = (
  position: number,
  hours: number,
  over: Partial<ChatMessageResponseDto>,
): ChatMessageResponseDto => ({
  ...messageBy(null, position, '', hoursAgo(hours)),
  ...over,
});

const quiet = (
  position: number,
  hours: number,
  checked: string,
): ChatMessageResponseDto =>
  event(position, hours, {
    kind: 'wake-up',
    takenUpBy: `run_juno_quiet_${position}`,
    wakeUp: {
      causes: [
        { kind: 'routine', subject: 'Read the nightly builds', late: false },
      ],
      quiet: checked,
      tookTooLong: false,
    },
  });

// One that an agent works on, and one that nobody started.
const junoTasks = () => {
  const open = (world().tasks[PLATFORM_ID] ?? []).filter(
    (task) => !task.finished,
  );

  return [
    ...open.filter((task) => task.progress === 'in-progress').slice(0, 1),
    ...open
      .filter((task) => task.progress === null && !task.startsOver)
      .slice(0, 1),
  ];
};

const junoChat = (): ChatRecord =>
  chatWith(
    'juno',
    {
      progress: 'in-progress',
      runId: 'run_juno_now',
      messages: [
        said(
          MAYA,
          0,
          75,
          'The main branch was red three times this week. Can you find out why?',
          'run_juno_1',
        ),
        ...junoTasks().map((task, at) =>
          event(1 + at, 74.9, {
            kind: 'proposed',
            runId: 'run_juno_1',
            proposal: proposalAt(PLATFORM_ID, task.stationId, {
              title: task.title,
              description: task.description,
              state: 'created',
              taskId: task.id,
            }),
          }),
        ),
        event(3, 60, {
          kind: 'task-ended',
          taskEnding: {
            taskId: 'task_gone',
            title: 'Turn the slow browser tests off',
            state: 'deleted',
            pullRequests: [],
            reason: null,
            station: null,
            by: PRIYA,
          },
        }),
        quiet(4, 52, 'All 14 builds of the night were green.'),
        quiet(
          5,
          28,
          'One build failed on its own change. The other 11 were green.',
        ),
        event(6, 27, {
          kind: 'renewed',
          renewal: {
            reason: 'size',
            summary:
              '**Open requests**\n\n- Find out why the main branch turns red.\n\n**Decisions**\n\n- No test is turned off.',
          },
        }),
        event(7, 2.1, {
          kind: 'wake-up',
          takenUpBy: 'run_artifact_3',
          wakeUp: {
            causes: [
              {
                kind: 'follow-up',
                subject: 'Write down the flaky tests',
                late: false,
              },
            ],
            quiet: null,
            tookTooLong: false,
          },
        }),
        said(
          SAM,
          8,
          0.4,
          'Nice. Have a look at last night’s failures too, please.',
          'run_juno_now',
        ),
      ],
    },
    [
      chatTurn('run_juno_1', hoursAgo(75), [
        { kind: 'tool', text: 'gh run list --branch main', tool: 'bash' },
        {
          kind: 'message',
          text: 'Two tests cause most of it: one waits on the real clock, the other shares a user with another test. I made a task for each.',
        },
      ]),
      chatTurn('run_juno_quiet_4', hoursAgo(52), [
        { kind: 'tool', text: 'gh run list --created today', tool: 'bash' },
      ]),
      chatTurn('run_juno_quiet_5', hoursAgo(28), [
        { kind: 'tool', text: 'gh run list --created today', tool: 'bash' },
      ]),
      chatTurn('run_artifact_3', hoursAgo(2.1), [
        {
          kind: 'message',
          text: 'I wrote down every flaky test of this month, so we can pick the next one together.',
        },
      ]),
      chatTurn('run_juno_now', hoursAgo(0.05), [
        { kind: 'tool', text: 'gh run view 8812 --log-failed', tool: 'bash' },
      ]),
    ],
  );

const junoThread = (): ChatRecord =>
  chatWith(
    'juno',
    {
      id: 'chat_juno_thread',
      title: 'Which flaky test is next?',
      scope: 'thread',
      startedFrom: 7,
      unread: true,
      messages: [
        said(
          TOM,
          0,
          1.9,
          'The export one, please. It blocks my release.',
          'run_thread_1',
        ),
        said(TOM, 1, 1.5, 'Make the test smaller.', null),
      ],
    },
    [
      chatTurn('run_thread_1', hoursAgo(1.9), [
        {
          kind: 'message',
          text: 'It runs out of memory at 2 GB. Can I give that runner 4 GB, or should I make the test smaller?',
        },
      ]),
    ],
  );

const THREADS = [
  'Release 2.0',
  'Move the runners to Frankfurt',
  'Shorter CI for docs',
  'Upgrade to Node 24',
  'Who reviews on Fridays?',
];

const threadInTeam = (title: string, at: number): ChatRecord =>
  chatWith(
    'juno',
    {
      id: `chat_thread_${at}`,
      title,
      scope: 'thread',
      messages: [
        said(
          at % 2 === 0 ? MAYA : PRIYA,
          0,
          20 + at * 26,
          'What is still open here?',
          `run_thread_team_${at}`,
        ),
      ],
    },
    [
      chatTurn(`run_thread_team_${at}`, hoursAgo(20 + at * 26), [
        {
          kind: 'message',
          text: 'Two pull requests wait for a review. The rest is merged.',
        },
      ]),
    ],
  );

export const QUESTION_THREAD_ID = 'chat_juno_question';

// Juno had a question of a task there, and nobody wrote in it yet.
const questionThread = (): ChatRecord =>
  chatWith(
    'juno',
    {
      id: QUESTION_THREAD_ID,
      title: 'Which region should the backup use?',
      scope: 'thread',
      unread: true,
      messages: [
        event(0, 1, {
          kind: 'wake-up',
          takenUpBy: 'run_question_1',
          wakeUp: {
            causes: [
              {
                kind: 'task-asked',
                subject: 'Which region should the backup use?',
                late: false,
              },
            ],
            quiet: null,
            tookTooLong: false,
          },
        }),
      ],
    },
    [
      chatTurn('run_question_1', hoursAgo(1), [
        {
          kind: 'message',
          text: 'I passed this on to your team. The two regions cost the same, but only one is close to your customers.',
        },
      ]),
    ],
  );

/** As the server lists them: the thread of a question is there once a person wrote in it. */
export const isListedThread = ({ scope, messages }: ChatResponseDto): boolean =>
  scope === 'thread' &&
  (messages.some(({ kind }) => kind === 'message') ||
    !messages.some(({ wakeUp }) =>
      wakeUp?.causes.some(({ kind }) => kind === 'task-asked'),
    ));

const privateChat = (
  id: string,
  title: string,
  hours: number,
  question: string,
  answer: string,
): ChatRecord =>
  chatWith(
    'juno',
    {
      id,
      title,
      scope: 'private',
      messages: [said(SAM, 0, hours, question, `run_${id}`)],
    },
    [
      chatTurn(`run_${id}`, hoursAgo(hours), [
        {
          kind: 'tool',
          text: 'rg "cache" .github/workflows',
          tool: 'bash',
        },
        { kind: 'message', text: answer },
      ]),
    ],
  );

const OLDER = [
  'Which tests can run in parallel?',
  'Is the staging build safe to retry?',
  'Who owns the export runner?',
  'What does the lint step check?',
  'Why did build 8790 take an hour?',
];

const miloChat = (): ChatRecord =>
  chatWith(
    'milo',
    {
      waitingForYou: true,
      messages: [
        event(0, 6, {
          kind: 'wake-up',
          takenUpBy: 'run_milo_1',
          wakeUp: {
            causes: [
              { kind: 'routine', subject: 'Look for new versions', late: true },
            ],
            quiet: null,
            tookTooLong: false,
          },
        }),
        event(1, 5.9, {
          kind: 'approval',
          runId: 'run_milo_1',
          approval: {
            kind: 'tool-call',
            name: 'linear create-issue',
            because: 'Your team asks before this tool runs.',
            inputs: [
              { name: 'title', value: 'Replace react-dates' },
              { name: 'team', value: 'Platform' },
            ],
            status: 'pending',
            edited: null,
            intent: 'create a Linear issue for the date picker',
            askedOf: null,
            decidedBy: null,
            reason: null,
          },
        }),
      ],
    },
    [
      chatTurn('run_milo_1', hoursAgo(6), [
        {
          kind: 'message',
          text: 'React 20 is out. Our code is ready, but `react-dates` does not support it and has had no release for two years.\n\nI want to plan our own date picker.',
        },
      ]),
    ],
  );

const routine = (
  id: string,
  title: string,
  over: Partial<PlannedRoutineResponseDto>,
): PlannedRoutineResponseDto => ({
  id,
  title,
  instruction: title,
  at: null,
  cron: null,
  on: null,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  place: { kind: 'main', chatId: null },
  state: 'active',
  by: { kind: 'agent', id: 'run_juno_1' },
  nextDueAt: null,
  ...over,
});

const NOTEBOOK: NotebookResponseDto[] = [
  {
    revision: 1,
    body: '## Builds\n\n- The export runner has 2 GB.',
    by: { kind: 'run', id: 'run_juno_1' },
    at: daysAgo(3),
  },
  {
    revision: 2,
    body: '## Builds\n\n- The export runner has 2 GB. Tom wants a smaller test, not more memory.\n- No test is turned off.\n\n## Waiting for\n\n- The board test needs a decision about its order.',
    by: { kind: 'person', id: TOM.id },
    at: hoursAgo(20),
  },
];

/** Juno at work, Milo waiting for an approval and Pip with nothing said yet. */
export const withAgentPages = (): void => {
  agentStore().agents = [
    teamAgent('Juno', { role: 'Keeps CI green' }),
    teamAgent('Milo', {
      role: 'Looks after dependencies',
      avatar: { shape: 'diamond', color: 'red' },
    }),
    teamAgent('Pip', {
      role: 'Writes the release notes',
      avatar: { shape: 'star', color: 'blue' },
      standing: 'paused',
    }),
    teamAgent('Nova', {
      teamId: GROWTH_ID,
      role: 'Watches the sign-up flow',
      avatar: { shape: 'clover', color: 'green' },
    }),
  ];

  const pages = agentPages();
  pages.presence = {
    juno: { mood: 'working', doing: 'Reading last night’s failed builds' },
    milo: { mood: 'waiting', waitsFor: { kind: 'you', name: null } },
  };
  pages.settings = {
    juno: {
      prompt: PROMPT,
      model: 'opus',
      effort: 'medium',
      tools: ['linear', 'sentry.list-issues'],
      tasks: {
        lines: (world().lines[PLATFORM_ID] ?? [])
          .slice(0, 1)
          .map((line) => line.key),
        file: 'propose',
        maxOpen: 5,
      },
    },
  };
  pages.spent = { juno: 18.4 };
  pages.notebooks = { juno: NOTEBOOK };
  pages.routines = {
    juno: [
      routine('routine_export', 'Check the export runner', {
        at: hoursAgo(-3),
        nextDueAt: hoursAgo(-3),
      }),
      routine('routine_nightly', 'Read the nightly builds', {
        cron: '0 7 * * 1-5',
        nextDueAt: hoursAgo(-15),
      }),
      routine('routine_weekly', 'Sum up the week', {
        cron: '0 16 * * 5',
        state: 'paused',
      }),
    ],
  };

  const chats = teamChats();
  chats[PLATFORM_ID] = [
    ...(chats[PLATFORM_ID] ?? []),
    junoChat(),
    junoThread(),
    ...THREADS.map(threadInTeam),
    questionThread(),
    privateChat(
      'chat_cache',
      'Explain our build cache',
      5,
      'I never understood our build cache. Can you explain it simply?',
      'Each step saves its result under a key made from its input files. If none of those files changed, the next build takes the saved result and skips the step.',
    ),
    ...OLDER.map((title, at) =>
      privateChat(
        `chat_older_${at}`,
        title,
        30 + at * 24,
        title,
        'I looked it up in the last builds.',
      ),
    ),
    miloChat(),
    chatWith('pip', {}),
  ];
};

/** Juno with a message in the team chat, and one in a private chat, that no runner took yet. */
export const withQueuedAgent = (): void => {
  withAgentPages();
  // As the server names it.
  agentPages().presence.juno = { mood: 'thinking', doing: null };

  const chats = teamChats()[PLATFORM_ID] ?? [];
  teamChats()[PLATFORM_ID] = chats.map((each) =>
    ['chat_juno', 'chat_cache'].includes(each.chat.id)
      ? {
          ...each,
          chat: {
            ...each.chat,
            progress: 'queued',
            runId: null,
            waiting: {
              reason: 'image-unavailable',
              since: hoursAgo(0.1),
              until: null,
              quiet: null,
              image: 'ghcr.io/acme/runner:2',
              harness: null,
            },
          },
        }
      : each,
  );
};

type Exchange = readonly [
  author: ChatMessageResponseDto['author'],
  asked: string,
  answer: string,
];

const IN_THE_TEAM_CHAT: readonly Exchange[] = [
  [
    PRIYA,
    'Can we make the build faster? It takes 20 minutes now.',
    'Most of that time goes into the browser tests. They run one after the other, and four runners could share them. The build would then take about 8 minutes.',
  ],
  [
    TOM,
    'What would four runners cost us?',
    'Nothing more. The tests need the same minutes in total, only at the same time.',
  ],
  [
    MAYA,
    'Then please do it. Which tests can’t run at the same time?',
    'Three of them use the same account:\n\n- Change the plan\n- Cancel the plan\n- Delete the account\n\nI’ll give each its own account first.',
  ],
  [
    PRIYA,
    'Is the release branch still green?',
    'Yes, all 6 builds since yesterday were green.',
  ],
  [
    TOM,
    'Build 8804 failed for me, but I only changed a text.',
    'That was not your change. The package registry did not answer for two minutes. I ran the build again, and it is green now.',
  ],
  [
    MAYA,
    'Does that happen often?',
    'Four times this month. A cache for the packages would prevent it, because the build then only needs the registry for new packages.',
  ],
];

const IN_THE_THREAD: readonly Exchange[] = [
  [
    TOM,
    'How small can the test get?',
    'It exports 50,000 rows today. 500 rows are enough to cover both file formats and the page break.',
  ],
  [
    MAYA,
    'Do we still notice when a large export gets slow?',
    'Not with this test. The nightly build can export the 50,000 rows instead, on the runner that has 8 GB.',
  ],
  [
    TOM,
    'Good. Do both, please.',
    'Done. The test takes 4 seconds now, and the nightly build has a new step for the large export.',
  ],
  [
    PRIYA,
    'Did the large export pass last night?',
    'Yes, in 71 seconds. I’ll tell you here when it takes longer than 90.',
  ],
];

// Goes on with a chat, up to the message that the agent works on now.
const goOn = (
  record: ChatRecord,
  exchanges: readonly Exchange[],
  // How many hours ago the first and the last of them were.
  [first, last]: readonly [number, number],
): ChatRecord => {
  const { chat, journals } = record;
  const now = chat.messages.filter(
    (message) => chat.runId !== null && message.takenUpBy === chat.runId,
  );
  const before = chat.messages.filter((message) => !now.includes(message));
  const turns = exchanges.map(([author, asked, answer], at) => ({
    author,
    asked,
    answer,
    runId: `run_${chat.id}_more_${at}`,
    hours: first - ((first - last) * at) / (exchanges.length - 1),
  }));
  const messages = [
    ...before,
    ...turns.map((turn) =>
      said(turn.author, 0, turn.hours, turn.asked, turn.runId),
    ),
    ...now,
  ].map((message, position) => ({ ...message, position }));

  return {
    chat: { ...chat, messages },
    journals: [
      ...journals,
      ...turns.map((turn) =>
        chatTurn(turn.runId, hoursAgo(turn.hours), [
          { kind: 'message', text: turn.answer },
        ]),
      ),
    ],
  };
};

/** The same pages, with a team chat and a thread that are longer than the window. */
export const withLongAgentChats = (): void => {
  withAgentPages();

  const chats = teamChats();
  chats[PLATFORM_ID] = (chats[PLATFORM_ID] ?? []).map((record) => {
    if (record.chat.id === 'chat_juno') {
      return goOn(record, IN_THE_TEAM_CHAT, [2, 0.6]);
    }

    return record.chat.id === 'chat_juno_thread'
      ? goOn(record, IN_THE_THREAD, [1.4, 0.3])
      : record;
  });
};
