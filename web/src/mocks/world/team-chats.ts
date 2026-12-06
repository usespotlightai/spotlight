import type {
  ChatMessageResponseDto,
  ProposalResponseDto,
  ChatResponseDto,
  JournalledRunResponseDto,
  JournalStepResponseDto,
  RunJournalResponseDto,
} from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import {
  DELIVERY_ID,
  GROWTH_ID,
  PLATFORM_ID,
  perWorld,
  world,
} from '@/mocks/world';
import { PRIYA, SAM } from '@/mocks/world/people';

export type ChatRecord = {
  chat: ChatResponseDto;
  journals: RunJournalResponseDto[];
};

const STEP_SECONDS = 25;

export const journalRunsOf = (
  journals: readonly RunJournalResponseDto[],
): JournalledRunResponseDto[] =>
  journals
    .filter(
      (journal, at) =>
        journals.findIndex((other) => other.runId === journal.runId) === at,
    )
    .map((journal) => {
      const steps = journals
        .filter((other) => other.runId === journal.runId)
        .flatMap((other) => other.steps);
      const messageCount = steps.filter(
        (step) => step.kind === 'message',
      ).length;

      return {
        runId: journal.runId,
        createdAt:
          journal.marks.startedAt ??
          journal.steps.at(0)?.startedAt ??
          new Date(0).toISOString(),
        stepCount: steps.length - messageCount,
        messageCount,
      };
    });

const takenUp = (record: ChatRecord): ChatRecord => {
  const runs = journalRunsOf(record.journals);
  const wakes = (message: ChatMessageResponseDto) =>
    message.kind === 'message' || message.kind === 'happened';
  const sent = record.chat.messages.filter(wakes);

  return {
    ...record,
    chat: {
      ...record.chat,
      messages: record.chat.messages.map((message) => {
        if (!wakes(message)) {
          return message;
        }

        const next = sent.at(sent.indexOf(message) + 1);
        const run = runs.find(
          (each) =>
            each.createdAt >= message.at && (!next || each.createdAt < next.at),
        );

        return { ...message, takenUpBy: run?.runId ?? null };
      }),
    },
  };
};

const secondsAfter = (at: string, seconds: number): string =>
  new Date(Date.parse(at) + seconds * 1_000).toISOString();

export type StepDraft = Pick<JournalStepResponseDto, 'kind' | 'text'> &
  Partial<Pick<JournalStepResponseDto, 'tool' | 'detail'>>;

const journalStep = (
  draft: StepDraft,
  startedAt: string,
): JournalStepResponseDto => ({
  status: draft.kind === 'tool' ? 'completed' : null,
  tool: null,
  detail: null,
  ms: draft.kind === 'tool' ? 1_800 : 0,
  locations: [],
  input: null,
  output: null,
  change: null,
  ...draft,
  startedAt,
});

export const chatTurn = (
  runId: string,
  sentAt: string,
  steps: readonly StepDraft[],
): RunJournalResponseDto => {
  const startedAt = secondsAfter(sentAt, 8);
  const endedAt = secondsAfter(startedAt, steps.length * STEP_SECONDS + 5);

  return {
    runId,
    attempt: 1,
    firstStep: 0,
    activity: null,
    background: [],
    ms: Date.parse(endedAt) - Date.parse(startedAt),
    spans: [],
    marks: {
      startedAt,
      readyAt: secondsAfter(startedAt, 3),
      firstAgentUpdateAt: secondsAfter(startedAt, 4),
      lastAgentUpdateAt: endedAt,
      agentStoppedAt: null,
      endedAt,
    },
    spent: {
      used: 6_000 + steps.length * 3_100,
      size: 200_000,
      cost: null,
      currency: null,
    },
    steps: steps.map((each, at) =>
      journalStep(each, secondsAfter(startedAt, 5 + at * STEP_SECONDS)),
    ),
  };
};

export const turnEndsAt = (journal: RunJournalResponseDto): string =>
  journal.marks.endedAt ?? new Date().toISOString();

export const messageBy = (
  author: ChatMessageResponseDto['author'],
  position: number,
  body: string,
  at: string,
  traces: ChatMessageResponseDto['traces'] = [],
): ChatMessageResponseDto => ({
  position,
  kind: 'message',
  body,
  at,
  author,
  runId: null,
  takenUpBy: null,
  attachments: [],
  traces,
  proposal: null,
  pullRequest: null,
});

export const proposalAt = (
  teamId: string,
  stationId: string,
  over: Pick<ProposalResponseDto, 'title' | 'description'> &
    Partial<
      Pick<
        ProposalResponseDto,
        'state' | 'taskId' | 'blockedBy' | 'blockedByTasks' | 'replacedBy'
      >
    >,
): ProposalResponseDto => {
  const line = world().lines[teamId]?.find((each) =>
    each.stations.some((station) => station.id === stationId),
  );
  const station = line?.stations.find((each) => each.id === stationId);

  return {
    lineId: line?.id ?? '',
    lineName: line?.name ?? null,
    stationId,
    stationName: station?.name ?? null,
    stationColor: station?.color ?? null,
    stationPosition: station?.position ?? null,
    stationCount: line?.stations.length ?? null,
    state: 'open',
    taskId: null,
    blockedBy: [],
    blockedByTasks: [],
    replacedBy: null,
    ...over,
  };
};

const proposed = (
  position: number,
  runId: string,
  at: string,
  proposal: ProposalResponseDto,
): ChatMessageResponseDto => ({
  position,
  kind: 'proposed',
  body: '',
  at,
  author: null,
  runId,
  takenUpBy: null,
  attachments: [],
  traces: [],
  proposal,
  pullRequest: null,
});

const chatOf = (
  over: Pick<ChatResponseDto, 'id' | 'title' | 'createdAt' | 'messages'> &
    Partial<ChatResponseDto>,
): ChatResponseDto => ({
  harness: 'claude-code',
  model: null,
  effort: null,
  repositories: [],
  targetStation: null,
  setup: null,
  updatedAt: over.createdAt,
  progress: null,
  waiting: null,
  waitingForYou: false,
  runId: null,
  ...over,
});

const retriesChat = (): ChatRecord => {
  const sentAt = hoursAgo(31);
  const first = chatTurn('run_chat_retries_1', sentAt, [
    {
      kind: 'thought',
      text: 'The retry schedule and the queue consumers both live in the worker.',
    },
    { kind: 'tool', tool: 'read', text: 'src/retries/deliver.ts' },
    { kind: 'tool', tool: 'read', text: 'src/retries/worker.ts' },
    {
      kind: 'tool',
      tool: 'bash',
      text: 'kubectl -n worker get deploy retry-worker -o yaml | rg RETRY_CONCURRENCY',
    },
    {
      kind: 'message',
      text: 'Retries pile up because Friday’s redeploy brought the retry worker back without `RETRY_CONCURRENCY`, so it takes no jobs at all: 1,204 sit in `webhook-retries` and 87 in `billing-retries`.\n\nOn top of that, endpoints that answer `410 Gone` are retried forever, so the queue never drains on its own. I would drain the stuck queues first, then add an alert so this cannot go quiet again.',
    },
  ]);
  const proposedAt = turnEndsAt(first);
  const followed = hoursAgo(1);
  const second = chatTurn('run_chat_retries_2', followed, [
    { kind: 'tool', tool: 'read', text: 'src/billing/reconcile.ts' },
    {
      kind: 'message',
      text: 'Leave `billing-retries` alone until billing is reconciled: replaying those jobs now would charge some customers twice. Drain `webhook-retries` first, and watch the dead-letter count while you do. It should fall by about 1,200 an hour.',
    },
  ]);

  return {
    chat: chatOf({
      id: 'chat_retries',
      waitingForYou: true,
      title: 'Why do retries pile up?',
      model: 'claude-opus-5',
      effort: 'high',
      repositories: ['acme/worker'],
      createdAt: sentAt,
      updatedAt: turnEndsAt(second),
      messages: [
        messageBy(
          SAM,
          0,
          'Why do retries pile up? Webhook deliveries have been failing since Friday’s deploy.',
          sentAt,
        ),
        proposed(
          1,
          'run_chat_retries_1',
          proposedAt,
          proposalAt(PLATFORM_ID, 'station_triage', {
            title: 'Drain the stuck retry queues',
            description:
              'Restore `RETRY_CONCURRENCY` on the worker, replay what can still be delivered, and stop retrying endpoints that answer `410 Gone`.',
            state: 'created',
            taskId: 'task_retries',
          }),
        ),
        proposed(
          2,
          'run_chat_retries_1',
          secondsAfter(proposedAt, 2),
          proposalAt(PLATFORM_ID, 'station_spec', {
            title: 'Alert when a retry queue has jobs older than an hour',
            description:
              'Page whoever is on call when the oldest job in any retry queue is more than an hour old.',
            blockedByTasks: [
              { taskId: 'task_retries', title: 'Drain the stuck retry queues' },
            ],
          }),
        ),
        proposed(
          3,
          'run_chat_retries_1',
          secondsAfter(proposedAt, 4),
          proposalAt(PLATFORM_ID, 'station_backlog', {
            title: 'Show retry history on the webhook page',
            description: null,
            state: 'dismissed',
          }),
        ),
        messageBy(
          SAM,
          4,
          'The drain is under way. Anything to watch for while billing is being reconciled?',
          followed,
          [{ taskId: 'task_retries', title: 'Drain the stuck retry queues' }],
        ),
      ],
    }),
    journals: [first, second],
  };
};

const implementationChat = (): ChatRecord => {
  const sentAt = hoursAgo(5);
  const answer = chatTurn('run_chat_small_prs_1', sentAt, [
    {
      kind: 'thought',
      text: 'The chat is about the station’s recent runs, so I start with the reviews that sent work back.',
    },
    {
      kind: 'tool',
      tool: 'bash',
      text: 'spotlight runs --station implementation --last 10',
    },
    {
      kind: 'tool',
      tool: 'bash',
      text: 'gh pr view 431 --repo acme/api --json additions,deletions',
    },
    {
      kind: 'message',
      text: 'Two of the last runs were sent back for size, and the Postgres driver upgrade mixed a migration that rewrites 1.3M invoice rows into the same pull request.\n\nI would add this to the Implementation prompt:\n\n> Before opening a pull request, count the changed lines. Above 400, split the work into a stack, and always put migrations in a pull request of their own.\n\nThat matches what the team already requires in memory M-47.',
    },
  ]);

  return {
    chat: chatOf({
      id: 'chat_small_prs',
      title: 'Make Implementation keep pull requests small',
      repositories: ['acme/api'],
      targetStation: {
        lineId: DELIVERY_ID,
        lineKey: 'delivery',
        lineName: 'Delivery',
        stationId: 'station_implementation',
        stationKey: 'implementation',
        stationName: 'Implementation',
      },
      createdAt: sentAt,
      updatedAt: turnEndsAt(answer),
      messages: [
        messageBy(
          SAM,
          0,
          'Its last runs were sent back twice for sprawling diffs. What should it do better?',
          sentAt,
        ),
      ],
    }),
    journals: [answer],
  };
};

const rateLimitsChat = (): ChatRecord => {
  const sentAt = hoursAgo(52);
  const answer = chatTurn('run_chat_rate_limits_1', sentAt, [
    { kind: 'tool', tool: 'read', text: 'src/http/middleware/index.ts' },
    {
      kind: 'message',
      text: 'There is no limit today: three partner tokens send up to 1,800 requests in the first minute after their nightly sync. A token bucket per API token, 600 requests a minute with bursts of 100, would cover every partner’s normal traffic and leave the dashboard alone, since it uses session cookies.',
    },
  ]);
  const proposedAt = turnEndsAt(answer);

  return {
    chat: chatOf({
      id: 'chat_rate_limits',
      progress: 'in-progress',
      title: 'Rate limiting for the public API',
      repositories: ['acme/api'],
      createdAt: sentAt,
      updatedAt: secondsAfter(proposedAt, 2),
      messages: [
        messageBy(
          SAM,
          0,
          'Partners hit the public API in bursts. How should we limit them without breaking the dashboard?',
          sentAt,
        ),
        proposed(
          1,
          'run_chat_rate_limits_1',
          proposedAt,
          proposalAt(PLATFORM_ID, 'station_triage', {
            title: 'Add rate limiting to the public API',
            description:
              'A token bucket per API token: 600 requests a minute, bursts of 100. Session-cookie requests are exempt.',
            state: 'created',
            taskId: 'task_rate_limits',
          }),
        ),
        proposed(
          2,
          'run_chat_rate_limits_1',
          secondsAfter(proposedAt, 2),
          proposalAt(PLATFORM_ID, 'station_backlog', {
            title: 'Publish the rate limits in the API docs',
            description:
              'Document the limits and the `Retry-After` header before the limits go live.',
          }),
        ),
      ],
    }),
    journals: [answer],
  };
};

const runningNow = (
  journal: RunJournalResponseDto,
  running: JournalStepResponseDto,
): RunJournalResponseDto => ({
  ...journal,
  activity: 'working',
  ms: null,
  spent: null,
  marks: {
    ...journal.marks,
    lastAgentUpdateAt: running.startedAt,
    endedAt: null,
  },
  steps: [...journal.steps, running],
});

const secondsAgo = (seconds: number): string =>
  new Date(Date.now() - seconds * 1_000).toISOString();

const proposalStatesChat = (): ChatRecord => {
  const sentAt = hoursAgo(3);
  const first = chatTurn('run_chat_proposal_states_1', sentAt, [
    { kind: 'tool', tool: 'read', text: 'src/webhooks/deliver.ts' },
    {
      kind: 'message',
      text: 'Signatures are checked after the body is parsed, so a large unsigned body is still read into memory. I would check the signature first.',
    },
  ]);
  const proposedAt = turnEndsAt(first);
  const askedAt = hoursAgo(2);
  const second = chatTurn('run_chat_proposal_states_2', askedAt, [
    {
      kind: 'message',
      text: 'Yes, that is two changes. Here they are on their own, so the size limit can ship first.',
    },
  ]);
  const splitAt = turnEndsAt(second);
  const nowAt = secondsAgo(110);
  const third = runningNow(
    chatTurn('run_chat_proposal_states_3', nowAt, [
      { kind: 'tool', tool: 'read', text: 'src/webhooks/limits.ts' },
    ]),
    {
      kind: 'tool',
      text: 'npm test -- webhooks',
      status: 'pending',
      tool: 'execute',
      detail: null,
      ms: 0,
      startedAt: secondsAgo(72),
      locations: [],
      input: null,
      output: null,
      change: null,
    },
  );
  const proposal = (
    title: string,
    state: ProposalResponseDto['state'],
    description: string | null = null,
  ) =>
    proposalAt(PLATFORM_ID, 'station_backlog', { title, description, state });

  return {
    chat: chatOf({
      id: 'chat_proposal_states',
      progress: 'in-progress',
      runId: 'run_chat_proposal_states_3',
      waitingForYou: true,
      title: 'Harden webhook signature checks',
      repositories: ['acme/api'],
      createdAt: sentAt,
      updatedAt: nowAt,
      messages: [
        messageBy(
          SAM,
          0,
          'Is anything wrong with how we check webhook signatures?',
          sentAt,
        ),
        proposed(1, 'run_chat_proposal_states_1', proposedAt, {
          ...proposal(
            'Check webhook signatures before parsing the body',
            'replaced',
            'Verify the signature on the raw body, and refuse bodies over 1 MB before reading them.',
          ),
          replacedBy: 4,
        }),
        proposed(
          2,
          'run_chat_proposal_states_1',
          secondsAfter(proposedAt, 2),
          proposal('Log every rejected webhook', 'dismissed'),
        ),
        messageBy(
          SAM,
          3,
          'Can you split the first one? The size limit is urgent.',
          askedAt,
        ),
        proposed(
          4,
          'run_chat_proposal_states_2',
          splitAt,
          proposal(
            'Refuse webhook bodies over 1 MB',
            'accepted',
            'Reject the request before reading a body over 1 MB.',
          ),
        ),
        proposed(
          5,
          'run_chat_proposal_states_2',
          secondsAfter(splitAt, 2),
          proposal(
            'Check webhook signatures on the raw body',
            'open',
            'Verify the signature before the body is parsed.',
          ),
        ),
        messageBy(SAM, 6, 'Run the webhook tests with the limit.', nowAt),
      ],
    }),
    journals: [first, second, third],
  };
};

const pullRequestChat = (): ChatRecord => {
  const sentAt = hoursAgo(2);
  const first = chatTurn('run_chat_pull_request_1', sentAt, [
    { kind: 'tool', tool: 'search', text: 'FileIcon' },
    { kind: 'tool', tool: 'edit', text: 'src/files/FileIcon.tsx' },
    { kind: 'tool', tool: 'execute', text: 'git push -u origin HEAD' },
    {
      kind: 'message',
      text: 'Videos now show the Film icon. I opened a pull request for it.',
    },
  ]);
  const openedAt = turnEndsAt(first);
  const failedAt = hoursAgo(1);
  const second = chatTurn('run_chat_pull_request_2', failedAt, [
    { kind: 'tool', tool: 'edit', text: 'src/files/FileIcon.tsx' },
    { kind: 'tool', tool: 'execute', text: 'git push' },
    {
      kind: 'message',
      text: 'The import order failed the lint check. I fixed it and pushed to the same branch.',
    },
  ]);
  const line = world().lines[PLATFORM_ID]?.find((each) =>
    each.stations.some((station) => station.id === 'station_review'),
  );
  const station = line?.stations.find((each) => each.id === 'station_review');

  return {
    chat: chatOf({
      id: 'chat_pull_request',
      title: 'Show icons for videos',
      repositories: ['acme/web'],
      createdAt: sentAt,
      updatedAt: turnEndsAt(second),
      messages: [
        messageBy(
          SAM,
          0,
          'Videos in the file list show no icon. Can you fix that?',
          sentAt,
        ),
        {
          position: 1,
          kind: 'opened',
          body: 'Show the Film icon for videos',
          at: openedAt,
          author: null,
          runId: 'run_chat_pull_request_1',
          takenUpBy: null,
          attachments: [],
          traces: [],
          proposal: null,
          pullRequest: {
            taskId: 'task_video_icons',
            url: 'https://github.com/acme/web/pull/412',
            state: 'held',
            lineName: line?.name ?? null,
            stationName: station?.name ?? null,
            stationColor: station?.color ?? null,
            stationPosition: station?.position ?? null,
            stationCount: line?.stations.length ?? null,
          },
        },
        {
          position: 2,
          kind: 'happened',
          body: 'The **lint** check failed on acme/web#412.\n\n```\nsrc/files/FileIcon.tsx\n  3:1  error  Imports are not sorted\n```',
          at: failedAt,
          author: null,
          runId: null,
          takenUpBy: null,
          attachments: [],
          traces: [],
          proposal: null,
          pullRequest: null,
        },
      ],
    }),
    journals: [first, second],
  };
};

const settingUpChat = (): ChatRecord => {
  const sentAt = secondsAgo(55);
  const startedAt = secondsAgo(50);
  const hook = (
    text: string,
    status: string,
    at: string,
    ms: number,
  ): JournalStepResponseDto => ({
    kind: 'hook',
    text,
    status,
    tool: null,
    detail: null,
    ms,
    startedAt: at,
    locations: [],
    input: null,
    output: null,
    change: null,
  });
  const journal = runningNow(
    {
      ...chatTurn('run_chat_setting_up_1', sentAt, []),
      marks: {
        startedAt,
        readyAt: null,
        firstAgentUpdateAt: null,
        lastAgentUpdateAt: null,
        agentStoppedAt: null,
        endedAt: null,
      },
      steps: [hook('restore', 'completed', startedAt, 6_000)],
    },
    hook('setup', 'running', secondsAgo(43), 0),
  );

  return {
    chat: chatOf({
      id: 'chat_setting_up',
      progress: 'in-progress',
      runId: 'run_chat_setting_up_1',
      title: 'Which endpoints still use the v1 client?',
      repositories: ['acme/api'],
      createdAt: sentAt,
      updatedAt: sentAt,
      messages: [
        messageBy(SAM, 0, 'Which endpoints still use the v1 client?', sentAt),
      ],
    }),
    journals: [journal],
  };
};

const quarterChat = (): ChatRecord => {
  const sentAt = hoursAgo(98);
  const answer = chatTurn('run_chat_quarter_1', sentAt, [
    {
      kind: 'tool',
      tool: 'bash',
      text: 'spotlight tasks --team platform --done --since 90d',
    },
    {
      kind: 'message',
      text: 'Most of last quarter went to incidents on the worker fleet. Three themes are important for next quarter:\n\n1. **Queues**: retries, dead letters and alerts on queue age.\n2. **Postgres**: the driver upgrade and connection pooling.\n3. **Public API**: rate limits and published docs.',
    },
  ]);

  return {
    chat: chatOf({
      id: 'chat_quarter',
      title: 'What should the platform team take on next quarter?',
      harness: 'codex',
      createdAt: sentAt,
      updatedAt: turnEndsAt(answer),
      messages: [
        messageBy(
          SAM,
          0,
          'What should the platform team take on next quarter?',
          sentAt,
        ),
      ],
    }),
    journals: [answer],
  };
};

const onboardingChat = (): ChatRecord => {
  const sentAt = hoursAgo(22);
  const answer = chatTurn('run_chat_onboarding_1', sentAt, [
    { kind: 'tool', tool: 'read', text: 'src/onboarding/Checklist.tsx' },
    {
      kind: 'message',
      text: 'The checklist has seven steps and 38% of new workspaces stop at step four, “Invite your team”. Cutting it to four steps, with inviting moved to the end, is worth an experiment.',
    },
  ]);
  const proposedAt = turnEndsAt(answer);

  return {
    chat: chatOf({
      id: 'chat_onboarding',
      title: 'Shorten the onboarding checklist',
      repositories: ['acme/web'],
      createdAt: sentAt,
      updatedAt: proposedAt,
      messages: [
        messageBy(
          PRIYA,
          0,
          'New workspaces drop off during onboarding. Where would you cut?',
          sentAt,
        ),
        proposed(
          1,
          'run_chat_onboarding_1',
          proposedAt,
          proposalAt(GROWTH_ID, 'station_design', {
            title: 'Test a shorter onboarding checklist',
            description:
              'Four steps instead of seven, with inviting the team moved to the end. Half of new workspaces see it.',
            state: 'created',
            taskId: 'task_onboarding_copy',
          }),
        ),
      ],
    }),
    journals: [answer],
  };
};

const SETUP_PULL_REQUEST = 'https://github.com/acme/infra/pull/12';

const setupChat = (): ChatRecord => {
  const sentAt = hoursAgo(4300);
  const answer = chatTurn('run_chat_setup_1', sentAt, [
    { kind: 'tool', tool: 'read', text: 'api/.github/workflows/ci.yml' },
    { kind: 'tool', tool: 'bash', text: 'spotlight tools call linear.labels' },
    {
      kind: 'message',
      text: 'The API runs `npm test` and `npm run lint` in CI, and Linear issues are triaged with the `bug`, `feature` and `chore` labels. I adapted the triage prompt to those labels and gave Implementation the CI commands as its check.\n\nThe pull request is open: https://github.com/acme/infra/pull/12',
    },
  ]);

  return {
    chat: chatOf({
      id: 'chat_setup',
      title:
        'Set up our configuration as code in acme/infra, under spotlight/.',
      repositories: ['acme/infra', 'acme/api'],
      setup: {
        repository: 'acme/infra',
        folder: 'spotlight',
        pullRequest: SETUP_PULL_REQUEST,
      },
      createdAt: sentAt,
      updatedAt: turnEndsAt(answer),
      messages: [
        messageBy(
          SAM,
          0,
          'Set up our configuration as code in acme/infra, under spotlight/.',
          sentAt,
        ),
      ],
    }),
    journals: [answer],
  };
};

const PASTED_LOG = Array.from(
  { length: 80 },
  (_, at) =>
    `2026-10-30T02:${String(at % 60).padStart(2, '0')}:14Z worker-${(at % 4) + 1} webhook delivery ${4120 + at} failed: 503 from billing, retry ${(at % 5) + 1} of 5`,
).join('\n');

const pastedLogChat = (): ChatRecord => {
  const sentAt = hoursAgo(30);
  const answer = chatTurn('run_chat_pasted_log_1', sentAt, [
    {
      kind: 'message',
      text: 'Every failure is a 503 from billing, and the retries land on the same minute. The deliveries back off by a fixed 60 seconds, so they all hit billing again together. Add jitter to the backoff before anything else.',
    },
  ]);

  return {
    chat: chatOf({
      id: 'chat_pasted_log',
      title: 'Why does this log keep failing?',
      createdAt: sentAt,
      updatedAt: turnEndsAt(answer),
      messages: [
        messageBy(
          SAM,
          0,
          `Why does this log keep failing?\n\n${PASTED_LOG}`,
          sentAt,
        ),
      ],
    }),
    journals: [answer],
  };
};

const failedRunChat = (): ChatRecord => {
  const sentAt = hoursAgo(3);
  const attempt = chatTurn('run_chat_failed_run_1', sentAt, [
    { kind: 'tool', tool: 'read', text: 'src/billing/webhooks.ts' },
  ]);
  const failedAt = turnEndsAt(attempt);

  return {
    chat: chatOf({
      id: 'chat_failed_run',
      title: 'Count the failed webhook deliveries',
      createdAt: sentAt,
      updatedAt: failedAt,
      messages: [
        messageBy(
          SAM,
          0,
          'How many webhook deliveries failed last week?',
          sentAt,
        ),
        {
          position: 1,
          kind: 'failed',
          body: "Internal error: You've hit your weekly limit",
          at: failedAt,
          author: null,
          runId: 'run_chat_failed_run_1',
          takenUpBy: null,
          attachments: [],
          traces: [],
          proposal: null,
          pullRequest: null,
        },
      ],
    }),
    journals: [attempt],
  };
};

const LONG_PROPOSAL = [
  'Webhook deliveries to billing fail with `503` since Friday’s deploy, and every retry lands on the same minute.',
  '## What to change',
  ...Array.from(
    { length: 12 },
    (_, at) =>
      `- Step ${at + 1}: give retry ${at + 1} a jittered backoff of up to ${2 ** (at % 6)} seconds and check that billing accepts the delivery.`,
  ),
  '## Done when',
  '- No two retries for the same endpoint land in the same second.',
  '- The retry queues stay empty for a full day.',
].join('\n\n');

const longProposalChat = (): ChatRecord => {
  const sentAt = hoursAgo(29);
  const answer = chatTurn('run_chat_long_proposal_1', sentAt, [
    {
      kind: 'message',
      text: 'The backoff needs jitter on every retry. I propose one task with the full plan.',
    },
  ]);

  return {
    chat: chatOf({
      id: 'chat_long_proposal',
      title: 'Plan the backoff jitter',
      createdAt: sentAt,
      updatedAt: turnEndsAt(answer),
      messages: [
        messageBy(SAM, 0, 'Plan the backoff jitter as one task.', sentAt),
        proposed(
          1,
          'run_chat_long_proposal_1',
          secondsAfter(sentAt, 30),
          proposalAt(PLATFORM_ID, 'station_spec', {
            title: 'Add jitter to the webhook retry backoff',
            description: LONG_PROPOSAL,
          }),
        ),
      ],
    }),
    journals: [answer],
  };
};

const LONG_TURNS = 64;

const LONG_FILES = [
  'src/retries/deliver.ts',
  'src/retries/worker.ts',
  'src/billing/reconcile.ts',
  'src/queue/backoff.ts',
];

const longTurnSteps = (turn: number): StepDraft[] => [
  {
    kind: 'thought',
    text: `Pass ${turn + 1}: check the backoff against the queue before changing anything.`,
  },
  { kind: 'tool', tool: 'read', text: LONG_FILES[turn % LONG_FILES.length] },
  {
    kind: 'tool',
    tool: 'execute',
    text: `npm test -- backoff --shard ${turn + 1}`,
    detail: Array.from(
      { length: 40 },
      (_, line) => `✓ backoff waits ${2 ** (line % 8)}s on retry ${line + 1}`,
    ).join('\n'),
  },
  {
    kind: 'tool',
    tool: 'edit',
    text: LONG_FILES[(turn + 1) % LONG_FILES.length],
  },
  {
    kind: 'message',
    text: `Pass ${turn + 1} is done. The backoff now waits up to ${2 ** (turn % 6)} seconds with jitter, and the tests pass.`,
  },
];

export const STEPS_UNLOADED_CHAT = 'chat_steps_unloaded';

const longChat = (id = 'chat_long', proposes = true): ChatRecord => {
  const startedAt = hoursAgo(LONG_TURNS + 2);
  const journals = Array.from({ length: LONG_TURNS }, (_, turn) =>
    chatTurn(
      `run_chat_long_${turn + 1}`,
      secondsAfter(startedAt, turn * 3_600),
      longTurnSteps(turn),
    ),
  );
  const last = journals.at(-1);

  return {
    chat: chatOf({
      id,
      title: 'Tune the retry backoff, one pass at a time',
      repositories: ['acme/worker'],
      createdAt: startedAt,
      updatedAt: last ? turnEndsAt(last) : startedAt,
      messages: [
        ...Array.from({ length: LONG_TURNS }, (_, turn) =>
          messageBy(
            SAM,
            turn,
            turn === 0
              ? 'Tune the retry backoff, one pass at a time.'
              : `Do pass ${turn + 1}.`,
            secondsAfter(startedAt, turn * 3_600),
          ),
        ),
        ...(proposes
          ? [
              proposed(
                LONG_TURNS,
                `run_chat_long_${LONG_TURNS}`,
                secondsAfter(startedAt, (LONG_TURNS - 1) * 3_600 + 60),
                proposalAt(PLATFORM_ID, 'station_backlog', {
                  title: 'Ship the tuned retry backoff',
                  description:
                    'Release the backoff from the last pass behind a flag, then turn it on for the webhook queue first.',
                }),
              ),
            ]
          : []),
      ],
    }),
    journals,
  };
};

const seededChats = (): Record<string, ChatRecord[]> => ({
  [PLATFORM_ID]: [
    setupChat(),
    retriesChat(),
    implementationChat(),
    rateLimitsChat(),
    proposalStatesChat(),
    pullRequestChat(),
    settingUpChat(),
    quarterChat(),
    pastedLogChat(),
    failedRunChat(),
    longProposalChat(),
    longChat(),
    longChat(STEPS_UNLOADED_CHAT, false),
  ].map(takenUp),
  [GROWTH_ID]: [onboardingChat()].map(takenUp),
});

export const teamChats = perWorld((kind): Record<string, ChatRecord[]> =>
  kind === 'empty' ? { [PLATFORM_ID]: [], [GROWTH_ID]: [] } : seededChats(),
);
