import { describe, expect, it } from 'vitest';

import {
  acceptMemory,
  acceptTaskProposal,
  answerInboxItem,
  deleteReviewComment,
  disputeDecision,
  dismissTaskProposal,
  draftReviewComment,
  editReviewComment,
  listInbox,
  listTaskJournalRuns,
  listTaskProposals,
  listTaskNotes,
  listTasks,
  markInboxChatRead,
  markInboxItemRead,
  markInboxRequestRead,
  readInboxItem,
  readMemoryReview,
  readTaskReview,
  readStationAlert,
  readTaskDecisions,
  readTaskJournal,
  rejectMemory,
  reopenInboxChat,
  reopenInboxItem,
  reopenInboxRequest,
  resolveInboxItem,
  resolveInboxNotice,
  resolveInboxRequest,
  restoreTaskProposal,
  submitReview,
} from '@/lib/api';
import { type InboxPart, unreadCountOf } from '@/lib/inbox';
import { serveMockApi } from '@/mocks/testing';
import { GROWTH_ID, PLATFORM_ID, SLUG } from '@/mocks/world';
import {
  ALERT_ID,
  ALERT_REQUEST_ID,
  COST_ALERT_ID,
  COST_ALERT_REQUEST_ID,
  DECIDED_MEMORIES_REQUEST_ID,
  MEMORIES_REQUEST_ID,
  SETUP_ITEM_ID,
  STALLED_NOTICE_ID,
  TASK_PROPOSALS_REQUEST_ID,
} from '@/mocks/world/inbox';
import { inboxStore } from '@/mocks/world/inbox-store';

const inbox = async () => [
  ...(await listInbox({ path: { slug: SLUG }, throwOnError: true })).data.items,
  ...(
    await listInbox({
      path: { slug: SLUG },
      query: { state: 'resolved', limit: 200 },
      throwOnError: true,
    })
  ).data.items,
];

const itemIn = async (id: string) =>
  (await readInboxItem({ path: { slug: SLUG, itemId: id } })).data;

const RETRIES = {
  teamId: PLATFORM_ID,
  taskId: 'task_retries',
  runId: 'run_retries_2',
};

const RETRY_AFTER = { teamId: PLATFORM_ID, taskId: 'task_retry_after' };

const POSTGRES_TASK = { teamId: PLATFORM_ID, taskId: 'task_postgres' };

const foldedNotesOf = async (
  item: NonNullable<Awaited<ReturnType<typeof itemIn>>>,
) =>
  (
    await Promise.all(
      item.folded.map(
        async (visit) =>
          (
            await listTaskNotes({
              path: { teamId: item.teamId, taskId: item.taskId },
              query: { from: visit.first.position, to: visit.to },
              throwOnError: true,
            })
          ).data,
      ),
    )
  ).flat();

const approvalIn = async (itemId: string) => {
  const item = await itemIn(itemId);

  return [
    ...(item ? await foldedNotesOf(item) : []),
    ...(item?.notes ?? []),
  ].findLast((note) => note.approval)?.approval;
};

describe('the mock inbox', () => {
  serveMockApi();

  it('contains open and resolved work across both teams', async () => {
    const entries = await inbox();
    const ids = entries.flatMap((entry) =>
      entry.kind === 'task'
        ? [entry.id, ...entry.parts.map((part) => part.id)]
        : [entry.id],
    );

    expect(ids).toEqual(
      expect.arrayContaining([
        'task_rate_limits',
        'task_postgres',
        'task_onboarding_copy',
        MEMORIES_REQUEST_ID,
        ALERT_REQUEST_ID,
        STALLED_NOTICE_ID,
        TASK_PROPOSALS_REQUEST_ID,
      ]),
    );
    expect(entries.some((entry) => entry.resolved)).toBe(true);
    expect(entries.some((entry) => entry.unread)).toBe(true);
    expect(new Set(entries.map((entry) => entry.teamId))).toEqual(
      new Set([PLATFORM_ID, GROWTH_ID]),
    );
  });

  it('names the person who moved a task in its conversation', async () => {
    const disk = await itemIn('task_disk:0');
    const notes = disk?.kind === 'task' ? disk.notes : [];

    expect(notes.find((each) => each.move !== null)?.move).toEqual({
      station: 'Resolved',
      by: 'person',
      person: { id: 'user_4', name: 'Tom Becker', image: null },
      why: 'The disk alert is in place.',
    });
  });

  it('resolves a chat whose answer is read and leaves nothing to decide, and keeps one with an open proposal', async () => {
    const chatEntry = async (id: string) =>
      (await inbox()).find((each) => each.kind === 'chat' && each.id === id);
    const read = (chatId: string) =>
      markInboxChatRead({ path: { slug: SLUG, chatId }, throwOnError: true });

    const quarter = inboxStore().entries.find(
      (each) => each.kind === 'chat' && each.id === 'chat_quarter',
    );
    if (quarter?.kind === 'chat') {
      quarter.resolved = false;
    }

    await read('chat_quarter');
    await read('chat_retries');

    expect(await chatEntry('chat_quarter')).toMatchObject({ resolved: true });
    expect(await chatEntry('chat_retries')).toMatchObject({ resolved: false });
  });

  it('keeps a chat open on read when the person reopened it', async () => {
    await reopenInboxChat({
      path: { slug: SLUG, chatId: 'chat_quarter' },
      throwOnError: true,
    });
    await markInboxChatRead({
      path: { slug: SLUG, chatId: 'chat_quarter' },
      throwOnError: true,
    });

    expect(
      (await inbox()).find(
        (each) => each.kind === 'chat' && each.id === 'chat_quarter',
      ),
    ).toMatchObject({ resolved: false });
  });

  it('answers a question, and its pending review is answered', async () => {
    await answerInboxItem({
      path: { slug: SLUG, itemId: 'task_rate_limits:0' },
      body: { body: 'Per API key.' },
      throwOnError: true,
    });

    const item = await itemIn('task_rate_limits:0');
    const { data: tasks } = await listTasks({
      path: { teamId: PLATFORM_ID },
      throwOnError: true,
    });

    expect(item?.resolved).toBe(true);
    expect(item?.notes.at(-1)).toMatchObject({
      kind: 'answered',
      body: 'Per API key.',
      author: { name: 'Sam Rivera' },
    });
    expect(
      tasks.items.find((task) => task.id === 'task_rate_limits')
        ?.awaitingReview,
    ).toBeNull();
  });

  it('grants a tool call with the inputs a person changed', async () => {
    await answerInboxItem({
      path: { slug: SLUG, itemId: 'task_latency:0' },
      body: {
        body: '',
        approve: true,
        ask: 0,
        inputs: [{ name: 'for', value: '20m' }],
      },
      throwOnError: true,
    });

    const approval = (await itemIn('task_latency:0'))?.notes[0]?.approval;

    expect(approval?.status).toBe('approved');
    expect(approval?.edited).toEqual([{ name: 'for', value: '20m' }]);
  });

  it('refuses a decision that does not name the ask it decides, or names an older one', async () => {
    const decide = (ask?: number) =>
      answerInboxItem({
        path: { slug: SLUG, itemId: 'task_latency:0' },
        body: {
          body: '',
          approve: true,
          ...(ask === undefined ? {} : { ask }),
        },
      });

    expect((await decide()).response?.status).toBe(400);
    expect((await decide(1)).response?.status).toBe(409);
    expect((await itemIn('task_latency:0'))?.notes[0]?.approval?.status).toBe(
      'pending',
    );
  });

  it('requests approvals in every status', async () => {
    expect(await approvalIn('task_checkout:0')).toMatchObject({
      kind: 'harness-permission',
      status: 'pending',
      askedOf: null,
    });
    expect(await approvalIn('task_signup_survey:0')).toMatchObject({
      kind: 'tool-call',
      name: 'linear.comment',
      status: 'pending',
      askedOf: null,
    });
    expect(await approvalIn('task_pricing_toggle:0')).toMatchObject({
      status: 'pending',
      askedOf: { name: 'Priya Nair' },
    });
    expect(await approvalIn('task_disk:0')).toMatchObject({
      kind: 'harness-permission',
      status: 'dismissed',
    });

    const edited = await approvalIn('task_referral:0');

    expect(edited?.status).toBe('approved');
    expect(edited?.edited?.[1]?.value).not.toBe(edited?.inputs[1]?.value);
  });

  it('answers the team’s setup, long since done', async () => {
    expect(await itemIn(SETUP_ITEM_ID)).toMatchObject({
      title: 'Set up your team',
      resolved: true,
      notes: [expect.objectContaining({ form: 'setup' })],
    });
  });

  describe('with proposed memories, two alerts and a station question on one task', () => {
    const GROUPED = [
      MEMORIES_REQUEST_ID,
      COST_ALERT_REQUEST_ID,
      ALERT_REQUEST_ID,
    ];
    const TASK = 'task_rate_limits';

    const onOneTask = () => {
      for (const entry of inboxStore().entries) {
        if (entry.kind === 'task' && GROUPED.includes(entry.id)) {
          Object.assign(entry, { taskId: TASK, unread: true, resolved: false });
        }
      }
    };

    const open = async () =>
      (await listInbox({ path: { slug: SLUG }, throwOnError: true })).data
        .items;

    const taskIn = async () =>
      (await open()).filter(
        (entry) => entry.kind === 'task' && entry.taskId === TASK,
      );

    // What Resolve and Reopen on the row send: one call per part it covers.
    const eachPart = async (
      choose: (part: InboxPart) => boolean,
      forConversation: typeof resolveInboxItem,
      forRequest: typeof resolveInboxRequest,
    ) => {
      for (const part of (await itemIn(TASK))?.parts.filter(choose) ?? []) {
        await (part.form === null
          ? forConversation({
              path: { slug: SLUG, itemId: part.id },
              throwOnError: true,
            })
          : forRequest({
              path: { slug: SLUG, requestId: part.id },
              throwOnError: true,
            }));
      }
    };
    const resolveAll = () =>
      eachPart(
        (part) => part.resolvable,
        resolveInboxItem,
        resolveInboxRequest,
      );

    it('lists the task once, counting each part on it', async () => {
      onOneTask();

      const rows = await taskIn();
      const row = rows.at(0);

      expect(rows).toHaveLength(1);
      expect(row).toMatchObject({
        id: TASK,
        conversationId: `${TASK}:0`,
        latest: { kind: 'question', count: 1 },
      });
      expect(row?.kind === 'task' && row.parts).toHaveLength(4);
      expect(row?.unreadCount).toBe(
        row?.kind === 'task' ? row.parts.length : 0,
      );
      expect(row?.unreadCount).toBe(4);
    });

    it('counts down as the questions are answered, and resolves once the last one is', async () => {
      onOneTask();
      await answerInboxItem({
        path: { slug: SLUG, itemId: `${TASK}:0` },
        body: { body: 'Per API key.' },
        throwOnError: true,
      });

      const left = (await taskIn()).at(0);

      expect(left?.unreadCount).toBe(
        left?.kind === 'task'
          ? left.parts.filter((part) => part.form !== null).length
          : 0,
      );

      for (const requestId of GROUPED) {
        await resolveInboxRequest({
          path: { slug: SLUG, requestId },
          throwOnError: true,
        });
      }

      expect(await taskIn()).toEqual([]);
      expect(await itemIn(TASK)).toMatchObject({
        resolved: true,
        unreadCount: 0,
      });
    });

    it('opens again at the top when something new arrives', async () => {
      onOneTask();
      await resolveAll();

      expect(await taskIn()).toEqual([]);

      await reopenInboxRequest({
        path: { slug: SLUG, requestId: MEMORIES_REQUEST_ID },
        throwOnError: true,
      });

      const [top] = await open();

      expect(top).toMatchObject({ id: TASK, resolved: false });
    });

    it('resolves everything in it, and reopens what that resolved', async () => {
      onOneTask();
      await resolveAll();

      expect((await itemIn(TASK))?.parts.every((part) => !part.open)).toBe(
        true,
      );

      await eachPart(
        (part) => part.reopenable,
        reopenInboxItem,
        reopenInboxRequest,
      );

      expect(
        (await itemIn(TASK))?.parts.filter((part) => part.open),
      ).toHaveLength(4);
    });

    it('opens the task from an old link to one of its questions', async () => {
      onOneTask();

      expect(await itemIn(COST_ALERT_REQUEST_ID)).toMatchObject({
        id: TASK,
      });
    });

    it('keeps chats apart, and counts the badge as the items do', async () => {
      onOneTask();
      const entries = await open();

      expect(
        entries.filter((entry) => entry.kind === 'chat').length,
      ).toBeGreaterThan(0);
      expect(unreadCountOf(entries)).toBe(
        entries.reduce((sum, entry) => sum + entry.unreadCount, 0),
      );
      expect(unreadCountOf(entries)).toBeGreaterThanOrEqual(4);
    });
  });

  it('marks items and inbox requests read, and resolves notices', async () => {
    await markInboxItemRead({
      path: { slug: SLUG, itemId: 'task_rate_limits:0' },
      throwOnError: true,
    });
    await markInboxRequestRead({
      path: { slug: SLUG, requestId: MEMORIES_REQUEST_ID },
      throwOnError: true,
    });
    await resolveInboxNotice({
      path: { slug: SLUG, noticeId: STALLED_NOTICE_ID },
      throwOnError: true,
    });

    const entries = await inbox();
    const unreadOf = (id: string) =>
      entries
        .flatMap((entry) => (entry.kind === 'task' ? entry.parts : []))
        .find((part) => part.id === id)?.unread;

    expect(unreadOf('task_rate_limits:0')).toBe(false);
    expect(unreadOf(MEMORIES_REQUEST_ID)).toBe(false);
    expect(
      entries.find((entry) => entry.id === STALLED_NOTICE_ID)?.resolved,
    ).toBe(true);
  });

  it('lists a task’s journalled runs oldest first and reads one run’s journal', async () => {
    const { data: runs } = await listTaskJournalRuns({
      path: { slug: SLUG, taskId: 'task_postgres' },
      throwOnError: true,
    });
    const { data } = await readTaskJournal({
      path: { slug: SLUG, taskId: 'task_postgres', runId: 'run_postgres_2' },
      throwOnError: true,
    });

    expect(runs.map((run) => run.runId)).toEqual([
      'run_postgres_1',
      'run_postgres_2',
      'run_postgres_review',
      'run_postgres_fix',
      'run_postgres_3',
    ]);
    expect(data.map((journal) => journal.runId)).toEqual(['run_postgres_2']);
    expect(data[0]?.steps.some((step) => step.change)).toBe(true);
  });

  it('reads the alert that fired at the Implementation station', async () => {
    const { data } = await readStationAlert({
      path: { teamId: PLATFORM_ID, alertId: ALERT_ID },
      throwOnError: true,
    });

    expect(data.stationId).toBe('station_implementation');
    expect(data.rule).toMatchObject({
      measure: 'sent_back_rate',
      risesBy: 0.2,
      over: 20,
    });
    expect(data.series.at(-1)?.runId).toBe(data.runId);
  });

  it('fires a cost alert that is still active beside one that resolved', async () => {
    const { data: cost } = await readStationAlert({
      path: { teamId: PLATFORM_ID, alertId: COST_ALERT_ID },
      throwOnError: true,
    });
    const { data: sentBack } = await readStationAlert({
      path: { teamId: PLATFORM_ID, alertId: ALERT_ID },
      throwOnError: true,
    });

    expect(cost.rule).toMatchObject({ measure: 'cost_per_run', above: 2 });
    expect(cost.value).toBeGreaterThan(2);
    expect(cost.resolvedAt).toBeNull();
    expect((await itemIn(COST_ALERT_REQUEST_ID))?.resolved).toBe(false);
    expect(sentBack.resolvedAt).not.toBeNull();
    expect((await itemIn(ALERT_REQUEST_ID))?.resolved).toBe(true);
  });

  it('drafts, edits, deletes and submits review comments', async () => {
    const { data: drafted } = await draftReviewComment({
      path: POSTGRES_TASK,
      body: { body: 'Batch it.', replyTo: 'comment_batching' },
      throwOnError: true,
    });
    await editReviewComment({
      path: { ...POSTGRES_TASK, commentId: drafted.id },
      body: { body: 'Batch it, 50k a time.' },
      throwOnError: true,
    });
    await deleteReviewComment({
      path: { ...POSTGRES_TASK, commentId: 'comment_pool_timeout' },
      throwOnError: true,
    });
    await submitReview({
      path: POSTGRES_TASK,
      body: { verdict: 'request-changes', body: 'Run the rewrite in batches.' },
      throwOnError: true,
    });

    const { data } = await readTaskReview({
      path: POSTGRES_TASK,
      throwOnError: true,
    });
    const mine = data.comments.find((each) => each.id === drafted.id);

    expect(mine).toMatchObject({
      body: 'Batch it, 50k a time.',
      replyTo: 'comment_batching',
      state: 'posted',
    });
    expect(
      data.comments.some((each) => each.id === 'comment_pool_timeout'),
    ).toBe(false);
    expect(data.reviews.at(-1)?.verdict).toBe('request-changes');
  });

  it('lets a review wait where the repository has no pull request yet', async () => {
    await submitReview({
      path: POSTGRES_TASK,
      body: { verdict: 'approve', repository: 'worker' },
      throwOnError: true,
    });

    const { data } = await readTaskReview({
      path: POSTGRES_TASK,
      throwOnError: true,
    });

    expect(data.reviews.at(-1)).toMatchObject({
      repository: 'worker',
      verdict: 'approve',
      state: 'sending',
    });
  });

  it('reads and disputes a task’s decisions', async () => {
    const { data: before } = await readTaskDecisions({
      path: { teamId: PLATFORM_ID, taskId: 'task_postgres' },
      throwOnError: true,
    });
    const { data: after } = await disputeDecision({
      path: {
        teamId: PLATFORM_ID,
        taskId: 'task_postgres',
        decisionId: 'decision_one_statement',
      },
      body: {
        path: 'migrations/0042_invoice_paid_at_precision.sql',
        reason: 'We agreed on batches.',
      },
      throwOnError: true,
    });

    expect(before.decisions[0]?.kind).toBe('deviation');
    expect(after.decisions[0]?.disputes).toEqual([
      expect.objectContaining({ byName: 'Sam Rivera' }),
    ]);
  });

  it('accepts a proposed memory once, and resolves the inbox request once none is still proposed', async () => {
    const { data: accepted } = await acceptMemory({
      path: { ...RETRIES, memoryId: 'memory_redeploy_check' },
      throwOnError: true,
    });

    expect(
      accepted.memories.map((memory) => [
        memory.state,
        memory.acceptedBy?.name ?? null,
      ]),
    ).toEqual([
      ['merged', null],
      ['merged', null],
      ['accepted', 'Sam Rivera'],
    ]);
    expect((await itemIn(MEMORIES_REQUEST_ID))?.resolved).toBe(true);

    const again = await acceptMemory({
      path: { ...RETRIES, memoryId: 'memory_redeploy_check' },
    });
    expect(again.response?.status).toBe(409);
  });

  it('shows the memories of the run as merged, and resolves the inbox request once the last is rejected', async () => {
    const { data: review } = await readMemoryReview({
      path: RETRIES,
      throwOnError: true,
    });

    expect(review.memories.map((memory) => memory.state)).toEqual([
      'merged',
      'merged',
      'proposed',
    ]);

    const { data: decided } = await rejectMemory({
      path: { ...RETRIES, memoryId: 'memory_redeploy_check' },
      throwOnError: true,
    });

    expect(decided.memories.map((memory) => memory.state)).toEqual([
      'merged',
      'merged',
      'closed',
    ]);
    expect((await itemIn(MEMORIES_REQUEST_ID))?.resolved).toBe(true);
  });

  it('shows memories already decided', async () => {
    const { data } = await readMemoryReview({
      path: { teamId: PLATFORM_ID, taskId: 'task_disk', runId: 'run_disk_1' },
      throwOnError: true,
    });

    expect(data.memories.map((memory) => memory.state)).toEqual([
      'merged',
      'closed',
    ]);
    expect((await itemIn(DECIDED_MEMORIES_REQUEST_ID))?.resolved).toBe(true);
  });

  it('counts each open task a run proposed, and resolves its inbox request once the last is decided', async () => {
    const proposalsPart = async () =>
      (await itemIn(TASK_PROPOSALS_REQUEST_ID))?.parts.find(
        (part) => part.form === 'task-proposals',
      );

    expect(await proposalsPart()).toMatchObject({
      kind: 'proposals',
      about: 'run_retry_after_1',
      asks: 2,
      open: true,
    });

    const early = await acceptTaskProposal({
      path: { ...RETRY_AFTER, number: 2 },
    });
    expect(early.response?.status).toBe(409);

    await acceptTaskProposal({
      path: { ...RETRY_AFTER, number: 1 },
      throwOnError: true,
    });
    await dismissTaskProposal({
      path: { ...RETRY_AFTER, number: 2 },
      body: {},
      throwOnError: true,
    });

    const { data: proposals } = await listTaskProposals({
      path: RETRY_AFTER,
      query: { runId: 'run_retry_after_1' },
      throwOnError: true,
    });
    const created = proposals[0]?.proposal.taskId;
    const { data: tasks } = await listTasks({
      path: { teamId: PLATFORM_ID },
      throwOnError: true,
    });

    expect(proposals.map((each) => each.proposal.state)).toEqual([
      'created',
      'dismissed',
      'dismissed',
    ]);
    expect(
      tasks.items
        .find((task) => task.id === created)
        ?.blockedBy.map((each) => each.id),
    ).toEqual(['task_retry_after']);
    expect((await proposalsPart())?.open).toBe(false);

    await restoreTaskProposal({
      path: { ...RETRY_AFTER, number: 3 },
      throwOnError: true,
    });

    expect(await proposalsPart()).toMatchObject({ asks: 1, open: true });
  });
});

const statusOf = async (call: Promise<{ response?: Response }>) =>
  (await call).response?.status;

describe('the mock inbox in an empty workspace', () => {
  serveMockApi('empty');

  it('contains only the open setup of the new team', async () => {
    const { data: journal } = await listTaskJournalRuns({
      path: { slug: SLUG, taskId: 'task_setup_platform' },
      throwOnError: true,
    });

    expect(
      (await inbox()).map((entry) => [
        entry.kind === 'task' ? entry.conversationId : entry.id,
        entry.resolved,
      ]),
    ).toEqual([[SETUP_ITEM_ID, false]]);
    expect(journal).toEqual([]);
  });

  it('answers empty', async () => {
    expect(
      await Promise.all([
        statusOf(
          listTaskJournalRuns({
            path: { slug: SLUG, taskId: 'task_postgres' },
          }),
        ),
        statusOf(
          readStationAlert({
            path: { teamId: PLATFORM_ID, alertId: ALERT_ID },
          }),
        ),
        statusOf(readTaskReview({ path: POSTGRES_TASK })),
        statusOf(
          readTaskDecisions({
            path: { teamId: PLATFORM_ID, taskId: 'task_postgres' },
          }),
        ),
        statusOf(readMemoryReview({ path: RETRIES })),
      ]),
    ).toEqual([404, 404, 404, 404, 404]);
  });
});
