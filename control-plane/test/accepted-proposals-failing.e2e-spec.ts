import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

import { AGENTS, type AgentsPort } from '@agents/application/ports/agents.port';
import {
  REPOSITORY_SETTINGS,
  type RepositorySettingsPort,
} from '@github/application/ports/repository-settings.port';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import {
  DEFAULT_RETRY,
  EventDelivery,
  LEASE_MS,
} from '@platform/events/event-delivery';
import { EventOutbox } from '@platform/events/event-outbox';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { CreateTaskFromProposal } from '@work/application/events/handlers/create-task-from-proposal.handler';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import {
  LINE_MAPS,
  type LineMapsPort,
} from '@work/application/ports/line-maps.port';
import {
  TASK_PLACEMENTS,
  type TaskPlacementsPort,
} from '@work/application/ports/task-placements.port';
import { AgentGoals } from '@work/application/services/agent-goals.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Goal } from '@work/domain/aggregates/goal.aggregate';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import {
  CHAT_REPOSITORY,
  type ChatRepository,
} from '@work/domain/repositories/chat.repository';
import {
  GOAL_REPOSITORY,
  type GoalRepository,
} from '@work/domain/repositories/goal.repository';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { GoalBudget } from '@work/domain/value-objects/goal-budget.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { GoalTerms } from '@work/domain/value-objects/goal-terms.vo';
import { GoalText } from '@work/domain/value-objects/goal-text.vo';
import { GoalTitle } from '@work/domain/value-objects/goal-title.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';

import { agentOn } from './support/agent';
import { openApp } from './support/app';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { mapOf, projectStations } from './support/stations';
import { createTeam } from './support/team';

const CREATING = 'work.create-task-from-proposal';
const OUTAGE = new Error('GitHub does not answer');

interface Accepted {
  readonly chat: Chat;
  readonly position: MessagePosition;
  readonly goal: Goal;
}

let app: INestApplication;
let db: DrizzleDatabase;
let chats: ChatRepository;
let agent: AgentId;
let goals: GoalRepository;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;

const branchLookup = (): MockInstance =>
  vi.spyOn(
    app.get<RepositorySettingsPort>(REPOSITORY_SETTINGS),
    'defaultBranchNameOf',
  );

const approvedGoalOf = async (agent: AgentId, chat: Chat): Promise<Goal> => {
  const terms = GoalTerms.of({
    doneWhen: GoalText.of('what done means', 'Nobody is locked out.'),
    lines: [line.id],
    budget: GoalBudget.of(50),
  });
  const goal = Goal.propose({
    id: GoalId.of(randomUUID()),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    agent,
    chatId: chat.id,
    proposedBy: RunId.of(randomUUID()),
    title: GoalTitle.of('Fix sign-in'),
    terms,
    plan: GoalText.of('a plan', 'First the login.'),
    at: new Date(),
  }).approve(terms, team.owner, new Date());
  await goals.add(goal);

  return goal;
};

const accepted = async (): Promise<Accepted> => {
  const run = RunId.of(randomUUID());
  const proposed = Chat.start({
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    startedBy: team.owner,
    agent,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Plan the login.'),
    lines: [],
    now: new Date(),
    newId: () => randomUUID(),
  })
    .assignRun(run, new Date())
    .propose({
      runId: run,
      placement: ProposalPlacement.of({
        lineId: line.id,
        stationId: line.backlog.id,
      }),
      title: TaskTitle.of('Fix the login'),
      description: null,
      base: Branch.of('release/1.x'),
      attachments: [
        Attachment.of({
          id: randomUUID(),
          name: 'mockup.png',
          contentType: 'image/png',
          size: 1024,
        }),
      ],
      at: new Date(),
    });
  const position = MessagePosition.of(proposed.messages.length - 1);

  await chats.add(proposed);
  await chats.save(
    present(await chats.find(proposed.id)).accept(
      position,
      team.owner,
      new Date(),
    ),
  );

  return {
    chat: proposed,
    position,
    goal: await approvedGoalOf(agent, proposed),
  };
};

const deliveryOf = async ({ chat }: Accepted) =>
  present(
    firstOf(
      await db
        .select({
          eventId: schema.eventDelivery.eventId,
          attempts: schema.eventDelivery.attempts,
          deliveredAt: schema.eventDelivery.deliveredAt,
          deadLetteredAt: schema.eventDelivery.deadLetteredAt,
        })
        .from(schema.eventDelivery)
        .innerJoin(
          schema.eventOutbox,
          eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
        )
        .where(
          and(
            eq(schema.eventDelivery.subscriber, CREATING),
            sql`${schema.eventOutbox.payload}::text like ${`%${chat.id.value}%`}`,
          ),
        )
        .orderBy(sql`${schema.eventOutbox.recordedAt} desc`)
        .limit(1),
    ),
  );

const madeDue = async (of: Accepted, before: Date): Promise<void> => {
  const { eventId } = await deliveryOf(of);

  await db
    .update(schema.eventDelivery)
    .set({ dueAt: new Date() })
    .where(
      and(
        eq(schema.eventDelivery.eventId, eventId),
        eq(schema.eventDelivery.subscriber, CREATING),
        isNull(schema.eventDelivery.deliveredAt),
        lt(schema.eventDelivery.dueAt, before),
      ),
    );
};

// Skips the backoff. A lease ends later than the longest backoff, so a delivery at work keeps its lease.
const attempted = async (of: Accepted): Promise<void> => {
  await madeDue(of, new Date(Date.now() + LEASE_MS - 30_000));
  await app.get(EventDelivery).processDue('contexts');
};

const settled = (of: Accepted) =>
  eventually(async () => {
    const delivery = await deliveryOf(of);

    if (delivery.deliveredAt || delivery.deadLetteredAt) {
      return delivery;
    }

    await attempted(of);

    return null;
  }, 25_000);

const proposalOf = async ({ chat, position }: Accepted) =>
  present(await chats.find(chat.id)).proposalAt(position);

const tasksFrom = ({ chat }: Accepted) =>
  db
    .select({ id: schema.task.id })
    .from(schema.task)
    .where(eq(schema.task.proposedInChatId, chat.id.value));

const finishGoal = ({ goal }: Accepted) =>
  app.get(AgentGoals).achieve(goal.agent, goal.id.value, 'Everybody signs in.');

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  chats = app.get(CHAT_REPOSITORY);
  goals = app.get(GOAL_REPOSITORY);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `failing-${randomUUID().slice(0, 8)}`,
  );
  agent = AgentId.of(await agentOn(app, team.teamId.value, team.owner.value));

  const created = Line.create({
    by: changeActorIn(),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    line: {
      ...present(
        BUILT_IN_LINES.find(
          (each) => each.role?.equals(LineRole.DELIVERY) === true,
        ),
      ),
      repositories: [LineRepositoryConfig.of(Repository.of('acme/api'))],
    },
    harness: HarnessId.of('claude-code'),
    newId: () => randomUUID(),
  });
  await app.get(DrizzleLineRepository).add(created);
  await projectStations(
    db,
    created.stations.map((each) => each.id.value),
  );
  line = mapOf(created);
}, 60_000);

afterEach(async () => {
  vi.restoreAllMocks();

  for (const goal of await goals.ofAgent(agent)) {
    await goals.remove(goal);
  }
});

afterAll(async () => {
  await app.close();
});

describe('an accepted proposal whose task cannot be created', () => {
  const stepsWork = () => {
    const files = app.get<AttachmentStorePort>(ATTACHMENT_STORE);
    vi.spyOn(files, 'copy').mockResolvedValue(undefined);
    vi.spyOn(files, 'taken').mockResolvedValue(undefined);
    branchLookup().mockResolvedValue('main');
  };

  it.each([
    {
      step: 'reading its line',
      fails: () => vi.spyOn(app.get<LineMapsPort>(LINE_MAPS), 'find'),
    },
    {
      step: 'copying its files',
      fails: () =>
        vi.spyOn(app.get<AttachmentStorePort>(ATTACHMENT_STORE), 'copy'),
    },
    { step: 'reading the default branch', fails: branchLookup },
    {
      step: 'reading its agent',
      fails: () => vi.spyOn(app.get<AgentsPort>(AGENTS), 'find'),
    },
    {
      step: 'storing the task',
      fails: () =>
        vi.spyOn(app.get<TaskPlacementsPort>(TASK_PLACEMENTS), 'placementsAt'),
    },
  ])(
    'is open again once $step failed on every attempt, and its agent can finish its goal',
    async ({ fails }) => {
      stepsWork();
      const failing: MockInstance = fails();
      failing.mockRejectedValue(OUTAGE);
      const proposal = await accepted();

      await expect(finishGoal(proposal)).rejects.toThrow(
        'Goal still has 1 open task',
      );
      const delivery = await settled(proposal);

      expect(delivery.deadLetteredAt).not.toBeNull();
      expect(delivery.attempts).toBe(DEFAULT_RETRY.maxAttempts);
      expect((await proposalOf(proposal)).state).toBe('open');
      expect(await tasksFrom(proposal)).toEqual([]);

      failing.mockRestore();
      await finishGoal(proposal);
      expect((await goals.find(proposal.goal.id))?.state).toBe('achieved');
    },
  );

  it('becomes one task after a short outage', async () => {
    stepsWork();
    branchLookup().mockRejectedValueOnce(OUTAGE).mockRejectedValueOnce(OUTAGE);
    const proposal = await accepted();

    const delivery = await settled(proposal);

    expect(delivery.deliveredAt).not.toBeNull();
    expect(delivery.attempts).toBe(3);
    expect(await tasksFrom(proposal)).toHaveLength(1);
    await eventually(
      async () => (await proposalOf(proposal)).state === 'created',
    );
  });

  it('becomes one task when a person accepts it again, also when its dead letter is queued again', async () => {
    stepsWork();
    branchLookup().mockRejectedValue(OUTAGE);
    const proposal = await accepted();
    await settled(proposal);

    branchLookup().mockResolvedValue('main');
    await chats.save(
      present(await chats.find(proposal.chat.id)).accept(
        proposal.position,
        team.owner,
        new Date(),
      ),
    );
    await app.get(EventDelivery).redeliver(CREATING, new Date(0));

    expect((await settled(proposal)).deliveredAt).not.toBeNull();
    await eventually(
      async () => (await proposalOf(proposal)).state === 'created',
    );
    await app.get(EventDelivery).drain();
    expect(await tasksFrom(proposal)).toHaveLength(1);
  });

  describe('while a slow attempt still runs', () => {
    const slowAttempt = async () => {
      stepsWork();
      let answer: (branch: string) => void = () => undefined;
      const lookup = branchLookup().mockReturnValue(
        new Promise<string>((resolve) => {
          answer = resolve;
        }),
      );
      const proposal = await accepted();
      const [event] = await db
        .select({ payload: schema.eventOutbox.payload })
        .from(schema.eventOutbox)
        .where(eq(schema.eventOutbox.id, (await deliveryOf(proposal)).eventId));
      // The app is at the event now, and waits for GitHub.
      await eventually(async () => lookup.mock.calls.length > 0);

      return {
        proposal,
        answer,
        event: app.get(EventOutbox).decode(present(event).payload),
      };
    };
    const deadLettered = (event: DomainEvent) =>
      app
        .get(CreateTaskFromProposal)
        .onAcceptanceDeadLetter(instanceOf(ProposalAccepted, event));

    it('stays open, and that attempt leaves no task', async () => {
      const { proposal, answer, event } = await slowAttempt();

      await deadLettered(event);
      expect((await proposalOf(proposal)).state).toBe('open');
      answer('main');

      expect((await settled(proposal)).deliveredAt).not.toBeNull();
      expect(await tasksFrom(proposal)).toEqual([]);
      expect((await proposalOf(proposal)).state).toBe('open');
    });

    it('becomes the task that this attempt is storing', async () => {
      const { proposal, answer, event } = await slowAttempt();
      // Outside the transaction of the attempt.
      const apart = AsyncLocalStorage.snapshot();
      let reopening: Promise<void> = Promise.resolve();
      const kept = chats.findUnchanging.bind(chats);
      vi.spyOn(chats, 'findUnchanging').mockImplementation(async (id) => {
        const chat = await kept(id);

        if (id.equals(proposal.chat.id)) {
          reopening = apart(() => deadLettered(event));
          await new Promise((resolve) => setTimeout(resolve, 300));
        }

        return chat;
      });
      answer('main');

      await eventually(
        async () => (await proposalOf(proposal)).state === 'created',
      );
      await reopening;
      expect(await tasksFrom(proposal)).toHaveLength(1);
      expect((await proposalOf(proposal)).state).toBe('created');
    });
  });

  it('is tried again once the lease ends when it could not be opened again', async () => {
    stepsWork();
    branchLookup().mockRejectedValue(OUTAGE);
    const proposal = await accepted();
    const save = chats.save.bind(chats);
    let refused = 0;
    vi.spyOn(chats, 'save').mockImplementation(async (chat) => {
      if (
        refused === 0 &&
        chat.id.equals(proposal.chat.id) &&
        chat.proposalAt(proposal.position).isOpen
      ) {
        refused += 1;
        throw new Error('The connection is lost');
      }

      await save(chat);
    });

    await eventually(async () => {
      // The delivery whose dead letter cannot be recorded fails where it is worked: here, or in the worker of the app.
      await attempted(proposal).catch(() => undefined);

      return refused > 0;
    }, 25_000);

    expect(await deliveryOf(proposal)).toMatchObject({
      attempts: DEFAULT_RETRY.maxAttempts - 1,
      deadLetteredAt: null,
    });
    expect((await proposalOf(proposal)).state).toBe('accepted');

    await madeDue(proposal, new Date(Date.now() + 2 * LEASE_MS));

    expect((await settled(proposal)).deadLetteredAt).not.toBeNull();
    expect((await proposalOf(proposal)).state).toBe('open');
  }, 60_000);

  it('can be dismissed', async () => {
    stepsWork();
    branchLookup().mockRejectedValue(OUTAGE);
    const proposal = await accepted();
    await settled(proposal);

    await chats.save(
      present(await chats.find(proposal.chat.id)).dismiss(
        proposal.position,
        team.owner,
        new Date(),
      ),
    );

    expect((await proposalOf(proposal)).state).toBe('dismissed');
  });
});
