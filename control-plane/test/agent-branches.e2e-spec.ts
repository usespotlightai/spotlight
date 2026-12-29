import { createHash, randomUUID } from 'node:crypto';

import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { DrizzleEffects } from '@platform/effects/drizzle-effects';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TellChatOfTaskEnding } from '@work/application/events/handlers/tell-chat-of-task-ending.handler';
import { ChatRunWork } from '@work/application/services/chat-run-work';
import { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import { keyOf } from '@work/application/services/question-key';
import { RunEffectScopes } from '@work/application/services/run-effect-scopes';
import { RunTraces } from '@work/application/services/run-traces.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleMainChats } from '@work/infrastructure/persistence/drizzle/ledgers/main-chats.ledger';
import { DrizzleRunMarks } from '@work/infrastructure/persistence/drizzle/ledgers/run-marks.ledger';
import { DrizzleChatReader } from '@work/infrastructure/persistence/drizzle/readers/chat.reader';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const NOW = new Date('2027-01-04T12:00:00.000Z');
const WORKSPACE = WorkspaceId.of(randomUUID());
const TEAM = TeamId.of(randomUUID());
const WEB = Repository.of('acme/web');
const FIX = Branch.of('fix/retries');

let database: TestDatabase;
let chats: DrizzleChatRepository;
let reader: DrizzleChatReader;
let standIns: MainChatStandIns;
let mains: DrizzleMainChats;

beforeAll(async () => {
  database = await openDatabase('agent_branches');
  const context = new DrizzleContext(database.db);

  chats = new DrizzleChatRepository(context, { dispatch: async () => {} });
  reader = new DrizzleChatReader(
    database.db,
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
    { progressOf: async () => [] },
  );
  standIns = new MainChatStandIns(new DrizzleMainChats(context), context);
  mains = new DrizzleMainChats(context);
}, 60_000);

afterAll(async () => {
  await database.close();
});

const working = async (chat: Chat): Promise<Chat> => {
  await chats.add(
    chat.assignRun(
      RunId.of(randomUUID()),
      NOW,
      ChatSetup.of({
        harness: HarnessId.of('claude-code'),
        model: null,
        effort: null,
        repositories: [WEB],
      }),
    ),
  );

  return present(await chats.find(chat.id));
};

const mainOf = (agent: AgentId) =>
  working(
    Chat.openMain({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      agent,
      title: ChatTitle.of('Juno'),
      now: NOW,
      newId: () => randomUUID(),
    }),
  );

const threadOf = (agent: AgentId, question: TaskQuestion | null) =>
  working(
    Chat.openThread({
      id: ChatId.of(randomUUID()),
      workspaceId: WORKSPACE,
      teamId: TEAM,
      agent,
      question,
      title: ChatTitle.of('Which region?'),
      now: NOW,
    }),
  );

// A new commit on the branch, unless it is named.
const to = (
  branch: Branch,
  commit = createHash('sha1').update(randomUUID()).digest('hex'),
  from = '0'.repeat(40),
) => RefUpdate.of({ ref: `refs/heads/${branch.value}`, from, to: commit });

const aQuestion = () =>
  TaskQuestion.of(TaskId.of(randomUUID()), NotePosition.of(3));

const pushOf = async (chat: Chat, ...branches: Branch[]) =>
  (
    await standIns.takenBranch(
      chat,
      present(chat.currentRunId),
      WEB,
      (branches.length > 0 ? branches : [FIX]).map((each) => to(each)),
    )
  )?.value ?? null;

const over = (chat: Chat) =>
  chats.save(
    chat.runEnded(present(chat.currentRunId), {
      session: null,
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    }).chat,
  );

describe('the branches that an agent pushes to from several chats (e2e)', () => {
  it('knows the threads for questions, and the runs of those and of the main chat', async () => {
    const agent = AgentId.of(randomUUID());
    const other = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const asked = await threadOf(agent, aQuestion());
    const outside = await threadOf(agent, null);

    await mainOf(other);
    await threadOf(other, aQuestion());

    const threads = await reader.questionThreadsOf(TEAM, agent);
    const runs = async () =>
      (await mains.runsFor(TEAM, agent)).map((each) => each.value).sort();

    expect(threads.map((each) => each.value)).toEqual([asked.id.value]);
    expect(await runs()).toEqual(
      [main, asked].map((each) => present(each.currentRunId).value).sort(),
    );

    await over(main);

    expect(await runs()).toEqual([asked.currentRunId?.value]);
    expect((await standIns.holderOf(asked)).equals(main.id)).toBe(true);
    expect((await standIns.holderOf(outside)).equals(outside.id)).toBe(true);
  });

  it('keeps a branch for the run that pushed first, until that run is over', async () => {
    const agent = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const asked = await threadOf(agent, aQuestion());
    const outside = await threadOf(agent, null);
    const more = Branch.of('fix/retries-more');

    expect(await pushOf(main)).toBeNull();
    expect(await pushOf(main)).toBeNull();
    expect(await pushOf(outside)).toBeNull();
    expect(await pushOf(asked, more, FIX)).toBe('fix/retries');
    // The refused push took nothing.
    expect(await pushOf(main, more)).toBeNull();

    await over(main);

    expect(await pushOf(asked, more, FIX)).toBeNull();
  });

  it('keeps the branch in one repository only, however its name is written', async () => {
    const agent = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const asked = await threadOf(agent, aQuestion());
    const pushTo = async (chat: Chat, repository: string) =>
      (
        await standIns.takenBranch(
          chat,
          present(chat.currentRunId),
          Repository.of(repository),
          [to(FIX)],
        )
      )?.value ?? null;

    expect(await pushTo(main, 'Acme/Web')).toBeNull();
    expect(await pushTo(asked, 'acme/web')).toBe('fix/retries');
    expect(await pushTo(asked, 'acme/api')).toBeNull();
    expect(await pushTo(main, 'acme/API')).toBe('fix/retries');
  });

  it('knows from which chat a commit came, on its branch and in its repository', async () => {
    const agent = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const asked = await threadOf(agent, aQuestion());
    const talk = await threadOf(agent, null);
    const first = '1'.repeat(40);
    const second = '2'.repeat(40);
    const unknown = '3'.repeat(40);
    const pushes = async (chat: Chat, commit: string) => {
      expect(
        await standIns.takenBranch(chat, present(chat.currentRunId), WEB, [
          to(FIX, commit),
        ]),
      ).toBeNull();

      return over(chat);
    };
    const replacing = (
      chat: Chat,
      commit: string,
      branch = FIX,
      repository = WEB,
    ) =>
      standIns.replacedFrom(
        chat,
        repository,
        to(branch, '9'.repeat(40), commit),
      );

    await pushes(main, first);
    await pushes(asked, second);

    expect(await replacing(main, second)).toBe('another-chat');
    expect(await replacing(asked, second)).toBe('this-chat');
    expect(await replacing(main, first)).toBe('this-chat');
    expect(await replacing(asked, first)).toBe('another-chat');
    expect(await replacing(main, second, FIX, Repository.of('Acme/Web'))).toBe(
      'another-chat',
    );

    // Nobody pushed these there, or the chat shares its branches with nobody.
    expect(await replacing(main, unknown)).toBeNull();
    expect(await replacing(main, second, Branch.of('fix/more'))).toBeNull();
    expect(
      await replacing(main, second, FIX, Repository.of('acme/api')),
    ).toBeNull();
    expect(await replacing(talk, second)).toBeNull();
    expect(await standIns.replacedFrom(main, WEB, to(FIX))).toBeNull();

    // It has the commit too, as after it took the branch back to it.
    const again = await threadOf(agent, aQuestion());

    await pushes(again, first);

    expect(await replacing(again, first)).toBe('this-chat');
    expect(await replacing(main, first)).toBe('this-chat');
    expect(await replacing(asked, first)).toBe('another-chat');
  });

  it('knows only the commit of the push that went, when two chats push at once', async () => {
    const agent = AgentId.of(randomUUID());
    const pushing = [
      await mainOf(agent),
      await threadOf(agent, aQuestion()),
    ].map((chat, at) => ({ chat, update: to(FIX, String(at + 1).repeat(40)) }));
    const push = ({ chat, update }: (typeof pushing)[number]) =>
      standIns.takenBranch(chat, present(chat.currentRunId), WEB, [update]);
    const known = ({ chat, update }: (typeof pushing)[number]) =>
      standIns.replacedFrom(
        chat,
        WEB,
        to(FIX, '9'.repeat(40), update.to.value),
      );
    const taken = await Promise.all(pushing.map(push));

    expect(taken.filter((each) => each === null)).toHaveLength(1);
    expect(await Promise.all(pushing.map(known))).toEqual(
      taken.map((each) => (each === null ? 'this-chat' : null)),
    );
    // The same run may push the same commit again.
    expect(await Promise.all(pushing.map(push))).toEqual(taken);
  });

  it('keeps every branch of one push, and knows the commit of each', async () => {
    const agent = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const asked = await threadOf(agent, aQuestion());
    const more = Branch.of('fix/more');
    const own = Branch.of('fix/own');
    const updates = [to(FIX), to(more)];

    expect(
      await standIns.takenBranch(
        main,
        present(main.currentRunId),
        WEB,
        updates,
      ),
    ).toBeNull();
    expect(await pushOf(asked, own, more)).toBe('fix/more');
    expect(await pushOf(asked, more, FIX)).toBe('fix/more');
    expect(await pushOf(asked, FIX, own)).toBe('fix/retries');
    expect(
      await Promise.all(
        updates.map(({ branch, to: commit }) =>
          standIns.replacedFrom(
            asked,
            WEB,
            to(present(branch), '9'.repeat(40), commit.value),
          ),
        ),
      ),
    ).toEqual(['another-chat', 'another-chat']);
  });

  it('frees the branch of a run that was lost, or that lost its chat', async () => {
    const agent = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const lost = await threadOf(agent, aQuestion());
    const more = Branch.of('fix/more');

    expect(await pushOf(lost)).toBeNull();
    expect(await pushOf(main)).toBe('fix/retries');

    await chats.save(lost.runEndedWithoutSession(present(lost.currentRunId)));

    expect(await pushOf(main)).toBeNull();

    const deleted = await threadOf(agent, aQuestion());

    expect(await pushOf(deleted, more)).toBeNull();
    expect(await pushOf(main, more)).toBe('fix/more');

    await chats.remove(deleted);

    expect(await pushOf(main, more)).toBeNull();
  });

  it('frees the branch of a run that took too long for its question, once it has stopped', async () => {
    const agent = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const question = aQuestion();
    const late = await working(
      Chat.openThread({
        id: ChatId.of(randomUUID()),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        agent,
        question,
        title: ChatTitle.of('Which region?'),
        now: NOW,
      }).woken(
        ChatWakeUp.of({
          reference: 'wake_1',
          trust: 'internal',
          causes: [
            {
              key: keyOf(question.task, question.ask),
              kind: 'task-asked',
              subject: 'Which region?',
              instruction: null,
              late: false,
              happened: null,
            },
          ],
        }),
        NOW,
      ),
    );

    // It pushed after Spotlight had decided to stop it.
    expect(await pushOf(late)).toBeNull();
    await chats.save(
      late.tookTooLong('wake_1', ChatMessageBody.of('It took too long.'), NOW),
    );
    expect(await pushOf(main)).toBe('fix/retries');

    const stopped = present(await chats.find(late.id));

    expect(stopped.hasCurrentRun(present(late.currentRunId))).toBe(true);
    await over(stopped);

    expect(await pushOf(main)).toBeNull();
  });

  it.each([1, 2])(
    'checks more pushes at once than a pool of %i has connections, and holds none while it asks GitHub',
    async (max) => {
      const agents = Array.from({ length: 3 }, () => AgentId.of(randomUUID()));
      const pushing: Chat[] = [];

      for (const agent of agents) {
        pushing.push(await mainOf(agent));

        for (let at = 0; at < 4; at += 1) {
          pushing.push(await threadOf(agent, aQuestion()));
        }
      }

      const pool = new Pool({
        connectionString: database.url,
        max,
        connectionTimeoutMillis: 5_000,
      });

      try {
        const context = new DrizzleContext(drizzle({ client: pool }));
        const few = new MainChatStandIns(
          new DrizzleMainChats(context),
          context,
        );
        const events = { dispatch: async () => {} };
        const traces = new RunTraces(
          new DrizzleEffects(context.db),
          partial<DispatchRepository>({}),
          partial<ChatRepository>({}),
          new DrizzleRunMarks(context),
        );
        let asked = 0;
        let withTransaction = 0;
        const github = partial<RepositorySettingsPort>({
          defaultBranchNameOf: async () => {
            asked += 1;
            withTransaction += context.transacting ? 1 : 0;

            return 'main';
          },
        });
        const answers = await Promise.all(
          pushing.map(async (chat) => {
            const work = new ChatRunWork(
              partial<LeasedRunFacts>({ runId: present(chat.currentRunId) }),
              chat,
              new DrizzleChatRepository(context, events),
              new DrizzleTaskRepository(context, events),
              github,
              { now: () => NOW, sleep: async () => {} },
              traces,
              few,
            );
            const refusal = await work.pushRefusal(WEB, [
              RefUpdate.of({
                ref: 'refs/heads/fix/at-once',
                from: 'a'.repeat(40),
                to: 'c'.repeat(40),
              }),
            ]);

            if (refusal === null) {
              await work.pushing();
            }

            return refusal;
          }),
        );

        expect([asked, withTransaction]).toEqual([pushing.length, 0]);
        // Nothing is still open when the pushes go on to GitHub.
        expect(pool.idleCount).toBe(pool.totalCount);

        // The run whose push goes has a mark, its branch and its commit, and no other one has any of them.
        const main = (chat: Chat) =>
          present(
            pushing.find(
              ({ scope }) =>
                scope.isMain && scope.agent?.value === chat.scope.agent?.value,
            ),
          ).id;
        const effects = new DrizzleEffects(database.db);

        expect(
          await Promise.all(
            pushing.map(async (chat) => {
              const runId = present(chat.currentRunId);
              const branch = {
                main: main(chat),
                repository: WEB,
                branch: Branch.of('fix/at-once'),
              };

              return {
                marked: await effects.scopesUnder(RunEffectScopes.ofRun(runId)),
                branches: (await mains.pushedBy([runId], [branch])).length,
                commit: await mains.pushedFrom(
                  chat.id,
                  branch,
                  CommitSha.of('c'.repeat(40)),
                ),
              };
            }),
          ),
        ).toEqual(
          pushing.map((chat, at) =>
            answers[at] === null
              ? {
                  marked: [
                    RunEffectScopes.ofAct(present(chat.currentRunId), 'push'),
                  ],
                  branches: 1,
                  commit: 'this-chat',
                }
              : { marked: [], branches: 0, commit: 'another-chat' },
          ),
        );

        for (const agent of agents) {
          const own = answers.filter((_, at) =>
            pushing[at]?.scope.agent?.equals(agent),
          );

          expect(own.filter((each) => each === null)).toHaveLength(1);
          expect(
            own.filter((each) => each?.includes('Another run of yours has')),
          ).toHaveLength(4);
        }
      } finally {
        await pool.end();
      }
    },
  );

  it('tells the main chat how a task ended on the one connection of the delivery', async () => {
    const agent = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const asked = await threadOf(agent, aQuestion());
    const pool = new Pool({
      connectionString: database.url,
      max: 1,
      connectionTimeoutMillis: 1_000,
    });

    try {
      const context = new DrizzleContext(drizzle({ client: pool }));
      const task = TaskId.of(randomUUID());

      await context.inTransaction(() =>
        new TellChatOfTaskEnding(
          new DrizzleChatRepository(context, { dispatch: async () => {} }),
          context,
          new MainChatStandIns(new DrizzleMainChats(context), context),
        ).on(
          new TaskEndingReported(
            task,
            WORKSPACE,
            asked.id,
            TaskEnding.of({
              task,
              title: TaskTitle.of('Back off'),
              state: 'completed',
              pullRequests: [],
            }),
            NOW,
          ),
        ),
      );
    } finally {
      await pool.end();
    }

    const heard = async (chat: Chat) =>
      present(await chats.find(chat.id)).messages.filter(
        (each) => each.kind === 'task-ended',
      ).length;

    expect(await heard(main)).toBe(1);
    expect(await heard(asked)).toBe(0);
  });

  it('lets one of two runs that push at the same moment go first', async () => {
    const agent = AgentId.of(randomUUID());
    const both = [await mainOf(agent), await threadOf(agent, aQuestion())];

    for (let at = 0; at < 20; at += 1) {
      const branch = Branch.of(`fix/${at}`);
      const answers = await Promise.all(
        both.map((each) => pushOf(each, branch)),
      );

      expect(answers.filter((each) => each === null)).toHaveLength(1);
    }
  });
});
