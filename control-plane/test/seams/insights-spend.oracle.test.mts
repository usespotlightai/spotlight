// What Agent chats and the runs Spotlight ran for a team cost, however often and in whatever order usage arrives.
//
//   attempt 2, then attempt 1 of the same run  // → attempt 2, which covers both
import { chatsInMemory } from '@insights/application/ports/chats.fake-spec';
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import { teamRunSpendInMemory } from '@insights/application/ports/team-run-spend.fake-spec';
import type { WorkPort } from '@insights/application/ports/work.port';
import { RecordChatSpend } from '@insights/application/services/record-chat-spend.service';
import { RecordTeamRunSpend } from '@insights/application/services/record-team-run-spend.service';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { inTransaction, TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const usageOf = (
  runId: string,
  cost: number,
  listed: boolean,
  requester: { readonly owner: string; readonly kind: string },
) => ({
  runId,
  workspaceId: WORKSPACE.value,
  requester: { ...requester, id: 'one', token: null, team: TEAM.value },
  listed,
  ms: 1000,
  steps: 1,
  errors: 0,
  changedLines: 0,
  contextTokens: null,
  contextWindow: null,
  contextOverflowed: false,
  harnessCost: cost,
  harnessCurrency: 'USD',
  inputTokens: null,
  outputTokens: null,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  servers: [],
  skillsRead: [],
  metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
});

const CHAT = { owner: 'work', kind: 'chat' };
const TASK = { owner: 'work', kind: 'task' };
const REVIEW = { owner: 'assist', kind: 'session' };

const EVENTS = {
  'chat run': { usage: usageOf('chat run', 1, true, CHAT), attempt: 1 },
  'unlisted chat run': { usage: usageOf('hidden', 2, false, CHAT), attempt: 1 },
  'task run': { usage: usageOf('task run', 4, true, TASK), attempt: 1 },
  'review, attempt 1': {
    usage: usageOf('review', 8, true, REVIEW),
    attempt: 1,
  },
  'review, attempt 2': {
    usage: usageOf('review', 16, true, REVIEW),
    attempt: 2,
  },
} as const;

const USED = [
  'chat run',
  'unlisted chat run',
  'task run',
  'review, attempt 1',
  'review, attempt 2',
] as const satisfies readonly (keyof typeof EVENTS)[];

const STEPS = [...USED, 'team deleted'] as const;

type Step = (typeof STEPS)[number];

const isUsed = (step: Step): step is (typeof USED)[number] => step in EVENTS;

const WORK = partial<WorkPort>({
  chatRunOf: async (runId, requester) =>
    requester.kind === 'chat'
      ? {
          runId,
          workspaceId: WORKSPACE,
          teamId: TEAM,
          chatId: 'chat_1',
          harness: 'claude-code',
          model: null,
          repositories: [],
        }
      : null,
});

oracleProperty({
  id: 'insights-spend',
  law: {
    statement:
      'What a listed chat run cost is kept once, and what a run Spotlight ran for a team cost is kept as of its latest attempt. Runs of tasks are counted with their stations instead, and nothing is kept for a deleted team, before or after.',
    authority:
      "team-run-spend.port.ts: 'Keeps what the run cost, as of its latest attempt'. chats.port.ts: 'Keeps what one run of a chat cost, once'. record-chat-spend.service.spec.ts: 'keeps nothing of a run of no chat, an unlisted run, or a team that was deleted'. station-insights.e2e-spec.ts: 'forgets what a deleted team’s Agent chats spent' and 'forgets what a deleted team’s runs spent'.",
    limits:
      'The ledgers are in-memory stand-ins, so not the SQL that keeps the latest attempt.',
  },
  owns: [
    'src/contexts/insights/application/services/record-chat-spend.service.ts#RecordChatSpend.usageRecorded',
    'src/contexts/insights/application/services/record-team-run-spend.service.ts#RecordTeamRunSpend.usageRecorded',
  ],
  histories: sequences(STEPS, 4),
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model: (steps) => {
    const has = (step: Step) =>
      !steps.includes('team deleted') && steps.includes(step);

    return {
      chats: has('chat run') ? { 'chat run': 1 } : {},
      runs: has('review, attempt 2')
        ? { review: 16 }
        : has('review, attempt 1')
          ? { review: 8 }
          : {},
    };
  },
  driver: noting(async (steps, observe) => {
    const chats = chatsInMemory();
    const runs = teamRunSpendInMemory();
    const deletions = deletionsInMemory();
    const chatSpend = new RecordChatSpend(
      WORK,
      chats,
      deletions,
      inTransaction,
    );
    const runSpend = new RecordTeamRunSpend(
      { sourceOf: async (requester) => `${requester.owner}.${requester.kind}` },
      runs,
      deletions,
      inTransaction,
    );
    const at = new Date(Date.UTC(2026, 8, 30));

    for (const step of steps) {
      if (isUsed(step)) {
        const { usage, attempt } = EVENTS[step];

        await chatSpend.usageRecorded(usage, at);
        await runSpend.usageRecorded({ ...usage, attempt }, at);
      } else {
        const scope = DeletionScope.ofTeam(WORKSPACE, TEAM);

        await deletions.markDeleted(scope);
        await chats.removeIn(scope);
        await runs.removeIn(scope);
      }
    }

    observe('kept', {
      chats: Object.fromEntries(
        [...chats.spending].map(([run, each]) => [
          run,
          each.harnessSpend?.amount,
        ]),
      ),
      runs: Object.fromEntries(
        [...runs.spending].map(([run, each]) => [
          run,
          each.harnessSpend?.amount,
        ]),
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'each run once, as of its latest attempt',
      seen(observations, 'kept'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'each run once, as of its latest attempt',
      history: { enumerated: 1 },
      corrupt: saying('kept', 'nothing'),
    },
  ],
});
