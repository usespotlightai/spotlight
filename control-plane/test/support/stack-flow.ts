import { randomInt, randomUUID } from 'node:crypto';

import type { PatchFile } from '@change-review/application/ports/patch-writer.port';
import { WorkAnswerGrades } from '@change-review/application/services/work-answer-grades.service';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import {
  DRAFTING_PURPOSE,
  GRADING_PURPOSE,
} from '@change-review/infrastructure/assist/assist-rounds';
import { addedUp } from '@change-review/infrastructure/change-stacks/added-up.fake-spec';
import { CHANGE_STACK_MARKER } from '@change-review/infrastructure/rendering/change-stack-comment';
import type { ChangeStackResponseDto } from '@change-review/presentation/http/dto/change-stack.response.dto';
import {
  GITHUB_WEBHOOKS,
  type GitHubWebhooksPort,
} from '@github/application/ports/github-webhooks.port';
import { PULL_REQUEST_COMMENTS } from '@github/application/ports/pull-request-comments.port';
import { githubComments } from '@github/infrastructure/github/github-comments.fake-spec';
import { GitHubPullRequestComments } from '@github/infrastructure/github/github-pull-request-comments';
import type { INestApplication } from '@nestjs/common';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, gt, like, lt } from 'drizzle-orm';
import type { Test } from 'supertest';

import { openApp, served, TEST_USER_HEADER } from './app';
import { bodyOf } from './body';
import { eventually } from './eventually';
import type { GitChange, GitRepository } from './git-repository';
import { deleteRunnersOf } from './runners';
import * as schema from './schema';
import { insertStations } from './stations';
import { type CreatedTeam, createTeam } from './team';

/** How long a control plane still gets answers out after its load balancer sends it nothing more. */
const DRAIN_MS = 500;

const IMAGE = 'ghcr.io/acme/runner:main';

export type Stack = ChangeStackResponseDto;

export interface DraftHunk {
  readonly id: string;
  readonly path: string;
}

export interface Drafting {
  readonly key: string;
  readonly runId: string;
  readonly hunks: readonly DraftHunk[];
  readonly files: Readonly<Record<string, string>>;
}

export interface Check {
  readonly stackId: string;
  readonly recheck: boolean;
  readonly repository: string | null;
  readonly base: string | null;
  readonly setup: string | null;
  readonly command: string;
  readonly change: {
    readonly files: readonly PatchFile[];
    readonly steps: readonly {
      readonly id: string;
      readonly startsOver: boolean;
      readonly hunks: readonly string[];
      readonly stopsOnFailure: boolean;
      readonly runsSetup: boolean;
    }[];
  };
}

interface PushDiffWork {
  readonly diffId: string;
  readonly repository: string;
  readonly baseTip: string;
  readonly head: string;
}

export interface Assignment {
  readonly token: string;
  readonly sandboxId: string | null;
  readonly work: {
    readonly run: {
      readonly id: string;
      readonly attempt: number;
      readonly spec: {
        readonly assist?: {
          readonly purpose: string;
          readonly files: Readonly<Record<string, string>>;
        };
      };
    } | null;
    readonly check: Check | null;
    readonly diff: PushDiffWork | null;
  };
}

export type Change = Pick<GitChange, 'diff' | 'base'>;

/** What the runners of the flow do with the work they claim. */
export interface Hands {
  changes: (runId: string) => Promise<Readonly<Record<string, Change>>>;
  handedOver: (runId: string) => Promise<void>;
  /** Whether the run ends while its changes are still on their way. */
  endsEarly: boolean;
  /** The station a run hands its task to, or `review` to wait for a person. */
  next: (runId: string) => string;
  draft: (drafting: Drafting) => unknown;
  /** Everything a session submits, one after another, until one is accepted. */
  submissions: (drafting: Drafting) => readonly unknown[];
  /** Whether a session goes on until the test finishes it. */
  keeps: (drafting: Drafting) => boolean;
  grade: () => unknown;
  passes: (
    files: Readonly<Record<string, string>>,
    step: string,
    stackId: string,
  ) => boolean | Promise<boolean>;
  pushed: (work: PushDiffWork) => Promise<Change>;
}

export interface KeptSession {
  readonly drafting: Drafting;
  readonly finish: () => Promise<void>;
}

export interface Submitted {
  readonly key: string;
  readonly status: number;
}

export interface Checked {
  readonly check: Check;
  readonly trees: Readonly<Record<string, string>>;
}

const hunksIn = (diffFile: string): DraftHunk[] => {
  const hunks: DraftHunk[] = [];
  let path = '';

  for (const line of diffFile.split('\n')) {
    path =
      /^## (.+?)(?: \(renamed from .+\))? \[[^\]]*\]$/.exec(line)?.[1] ?? path;
    const id = /^### (h\d+) \(/.exec(line)?.[1];

    if (id !== undefined) {
      hunks.push({ id, path });
    }
  }

  return hunks;
};

export const questionOn = (path: string): string =>
  `What breaks when ${path} is wrong?`;

const answerOn = (path: string): string => `Whatever reads ${path}.`;

/** One layer for each group of paths, in this order; without groups, one for each file. */
export const layered = (
  hunks: readonly DraftHunk[],
  groups: readonly (readonly string[])[] = [
    ...new Set(hunks.map((each) => each.path)),
  ].map((path) => [path]),
): unknown => ({
  cohorts: [
    {
      kind: 'change',
      title: 'Drain the queue',
      intent: 'Drains the queue in order.',
      joinedBecause: 'All of it drains the queue.',
      layers: groups.map((paths) => {
        const own = hunks.filter((each) => paths.includes(each.path));

        return {
          title: `Change ${paths.join(' and ')}`,
          summary: `Changes ${paths.join(' and ')}.`,
          dependsOn: [],
          ranges: own.map((each) => ({ hunk: each.id })),
          files: [...new Set(own.map((each) => each.path))].map((path) => ({
            path,
            note: 'Drains in order.',
          })),
          questions: [
            {
              question: questionOn(paths[0] ?? ''),
              answer: answerOn(paths[0] ?? ''),
              hunks: own.slice(0, 1).map((each) => each.id),
            },
          ],
        };
      }),
    },
  ],
});

type Overriding = (module: TestingModuleBuilder) => TestingModuleBuilder;

export class StackFlow {
  readonly #github = githubComments(
    () => new Promise((resolve) => setTimeout(resolve, randomInt(0, 15))),
  );
  readonly drafted: Drafting[] = [];
  readonly checked: Checked[] = [];
  readonly kept: KeptSession[] = [];
  readonly submitted: Submitted[] = [];
  readonly #sandboxes = new Set<string>();
  readonly #poolToken = `${'f'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
  readonly #host = `host-flow-${randomUUID().slice(0, 8)}`;
  readonly #installation = randomInt(1_000_000, 9_000_000);
  readonly #line = randomUUID();
  readonly #backlog = randomUUID();
  readonly #build = randomUUID();
  readonly #polish = randomUUID();
  #apps: readonly INestApplication[] = [];
  readonly #stopping = new Set<INestApplication>();
  /** What `delivered` still delivers on each control plane. */
  readonly #delivering = new Map<INestApplication, Promise<unknown>>();
  #team: CreatedTeam | null = null;
  #overriding: Overriding = (module) => module;
  readonly #defaults: Hands;
  hands: Hands;

  constructor(
    readonly owner: string,
    readonly repositories: Readonly<Record<string, GitRepository>>,
  ) {
    this.#defaults = {
      changes: async () => ({}),
      handedOver: async () => {},
      endsEarly: false,
      next: () => 'review',
      draft: ({ hunks }) => layered(hunks),
      submissions: (drafting) => [this.hands.draft(drafting)],
      keeps: () => false,
      grade: () => ({ verdict: 'right', feedback: '' }),
      passes: () => true,
      pushed: async () => {
        throw new Error('No push was expected');
      },
    };
    this.hands = this.#defaults;
  }

  /** The control plane that lives as long as the flow. */
  get app(): INestApplication {
    return present(firstOf(this.#apps));
  }

  /** Any control plane that serves requests now, as behind a load balancer. */
  private get anyApp(): INestApplication {
    return present(this.#apps[randomInt(this.#apps.length)]);
  }

  get team(): CreatedTeam {
    return present(this.#team);
  }

  get db(): DrizzleDatabase {
    return this.app.get(DRIZZLE);
  }

  async open(
    overriding: (module: TestingModuleBuilder) => TestingModuleBuilder = (
      module,
    ) => module,
  ): Promise<void> {
    this.#overriding = overriding;
    this.#apps = [await this.controlPlane()];
    await this.seated();
  }

  private async seated(): Promise<void> {
    this.#team = await createTeam(
      this.db,
      this.app.get(DrizzleTaskRepository),
      `flow-${randomUUID().slice(0, 8)}`,
    );
    await this.lineAdded();
    await this.db.insert(schema.githubConnection).values({
      workspaceId: this.team.workspaceId.value,
      installationId: String(this.#installation),
      version: 1,
    });
    await this.asOwner(
      'post',
      `/api/v1/resources/workspaces/${this.team.workspaceId.value}/runner-pools`,
    )
      .set('Idempotency-Key', randomUUID())
      .send({ key: 'hosts', labels: ['linux'], token: this.#poolToken })
      .expect(201);
    await this.reportedIn();
  }

  /** Sets this flow up in a workspace of its own on the control planes of another flow. */
  async openBeside(other: StackFlow): Promise<void> {
    this.#apps = other.#apps;
    await this.seated();
  }

  /** Starts one more control plane on the same database. */
  async joined(): Promise<void> {
    const app = await this.controlPlane(this.app);
    this.#apps = [...this.#apps, app];
  }

  /**
   * Stops the control plane that joined last, whatever it is doing, and starts another. Only the events that it
   * delivers are settled first, as EventDeliveryWorker does at a stop. Without that, the next server gets such an event
   * when its lease ends, after five minutes.
   */
  async restarted(): Promise<void> {
    const app = itemAt(this.#apps, this.#apps.length - 1);

    if (app === undefined || app === this.app) {
      return;
    }

    this.#stopping.add(app);
    this.#apps = this.#apps.filter((each) => each !== app);
    await new Promise((resolve) => setTimeout(resolve, DRAIN_MS));
    await this.#delivering.get(app);
    await app.close();
    await this.joined();
  }

  async close(): Promise<void> {
    if (this.#team) {
      await deleteRunnersOf(this.db, this.team.workspaceId.value);
    }
    for (const app of [...this.#apps].reverse()) {
      await app.close();
    }
    await Promise.all(
      Object.values(this.repositories).map((each) => each.remove()),
    );
  }

  does(hands: Partial<Hands>): void {
    this.hands = { ...this.#defaults, ...hands };
  }

  asOwner(method: 'get' | 'post' | 'delete', path: string): Test {
    return served(this.anyApp)
      [method](path)
      .set(TEST_USER_HEADER, this.team.owner.value);
  }

  async startedTask(): Promise<string> {
    const taskId = await this.addedTask();
    await this.startedOf(taskId);

    return taskId;
  }

  async addedTask(): Promise<string> {
    const { id } = bodyOf<{ id: string }>(
      await this.asOwner('post', `${this.line}/stations/${this.#backlog}/tasks`)
        .send({ title: 'Drain the queue' })
        .expect(201),
    );

    return id;
  }

  async startedOf(taskId: string): Promise<void> {
    const [task] = await this.db
      .select({ revision: schema.task.revision })
      .from(schema.task)
      .where(eq(schema.task.id, taskId));

    await this.asOwner('post', `${this.line}/tasks/${taskId}/move`)
      .send({ stationId: this.#build, revision: present(task).revision })
      .expect(200);
  }

  private get line(): string {
    return `/api/teams/${this.team.teamId.value}/lines/${this.#line}`;
  }

  /** Sends a message whatever the task does, and tells whether it was taken. */
  async said(taskId: string, body: string): Promise<boolean> {
    const { status } = await this.asOwner(
      'post',
      `/api/teams/${this.team.teamId.value}/tasks/${taskId}/messages`,
    ).send({ body });

    if (status >= 500) {
      throw new Error(`A message was answered ${status}`);
    }

    return status < 300;
  }

  async told(taskId: string, body: string): Promise<void> {
    await this.asOwner(
      'post',
      `/api/teams/${this.team.teamId.value}/tasks/${taskId}/messages`,
    )
      .send({ body })
      .expect(200);
  }

  /** The stacks as the page of the task shows them, which also lets a held one be drafted. */
  async page(taskId: string): Promise<readonly Stack[]> {
    return bodyOf<{ stacks: Stack[] }>(
      await this.asOwner(
        'get',
        `/api/teams/${this.team.teamId.value}/tasks/${taskId}/change-stacks`,
      ).expect(200),
    ).stacks;
  }

  /** The stacks as the page of the run shows them, superseded and failed ones too. */
  async runPage(runId: string): Promise<readonly Stack[]> {
    return bodyOf<{ stacks: Stack[] }>(
      await this.asOwner(
        'get',
        `/api/teams/${this.team.teamId.value}/runs/${runId}/change-stacks`,
      ).expect(200),
    ).stacks;
  }

  stored(taskId: string): Promise<(typeof schema.changeStack.$inferSelect)[]> {
    return this.db
      .select()
      .from(schema.changeStack)
      .where(eq(schema.changeStack.taskId, taskId))
      .orderBy(schema.changeStack.startedAt);
  }

  /** The stacks of the task once each one is checked, with no person looking at them before. */
  async checkedStacks(
    taskId: string,
    count: number,
  ): Promise<readonly Stack[]> {
    let seen = '';
    const checked = async () => {
      const stacks = await this.db
        .select({
          state: schema.changeStack.state,
          held: schema.changeStack.held,
          redrafting: schema.changeStack.redrafting,
          check: schema.stackCheck.status,
        })
        .from(schema.changeStack)
        .leftJoin(
          schema.stackCheck,
          eq(schema.stackCheck.stackId, schema.changeStack.id),
        )
        .where(eq(schema.changeStack.taskId, taskId));
      seen = JSON.stringify(stacks);

      return (
        stacks.length === count &&
        stacks.every((each) => each.check === 'checked')
      );
    };

    await this.until(checked).catch((error: unknown) => {
      throw new Error(
        `The task never had ${count} checked stacks: ${seen}: ${String(error)}`,
      );
    });

    return this.page(taskId);
  }

  /** What the change stack comments on the pull request say now. */
  commentsOn(url: string): readonly string[] {
    return this.#github
      .on(url.replace('https://github.com/', ''))
      .filter((each) => each.startsWith(CHANGE_STACK_MARKER));
  }

  async delivered(): Promise<void> {
    await Promise.all(
      this.#apps.map((app) => {
        const delivering = this.unlessStopping(app, () =>
          app.get(EventDelivery).drain(5_000),
        );
        this.#delivering.set(
          app,
          Promise.allSettled([this.#delivering.get(app), delivering]),
        );

        return delivering;
      }),
    );
  }

  /** Lets the time pass that jobs of the task's stacks wait before they look again. */
  async waitedOut(taskId: string): Promise<void> {
    const now = Date.now();

    await this.db
      .update(schema.changeStack)
      .set({ jobDueAt: new Date(now) })
      .where(
        and(
          eq(schema.changeStack.taskId, taskId),
          gt(schema.changeStack.jobDueAt, new Date(now)),
          lt(schema.changeStack.jobDueAt, new Date(now + 10 * 60_000)),
        ),
      );
  }

  sessionsOf(stackId: string): Promise<{ key: string }[]> {
    return this.db
      .select({ key: schema.assistSession.key })
      .from(schema.assistSession)
      .where(
        and(
          eq(schema.assistSession.purpose, DRAFTING_PURPOSE),
          like(schema.assistSession.key, `${stackId}:%`),
        ),
      );
  }

  async pullRequestOpened(
    taskId: string,
    repository: string,
    number: number,
  ): Promise<string> {
    const [task] = await this.db
      .select({ branch: schema.task.branch })
      .from(schema.task)
      .where(eq(schema.task.id, taskId));

    return this.webhook('opened', repository, number, {
      head: { ref: present(task).branch, sha: 'a'.repeat(40) },
      sender: { login: 'ada', type: 'User' },
    });
  }

  pushed(
    repository: string,
    number: number,
    push: {
      readonly head: string;
      readonly baseTip: string;
      readonly by: string;
    },
  ): Promise<string> {
    return this.webhook('synchronize', repository, number, {
      head: { ref: 'pushed', sha: push.head },
      base: { ref: 'main', sha: push.baseTip },
      sender: { login: push.by, type: 'User' },
    });
  }

  /** Works everything the flow's runners can claim until this is so. */
  until<T>(
    reached: () => Promise<T | null | undefined | false>,
    within = 20_000,
  ): Promise<T> {
    return eventually(async () => {
      await this.workedOnce();
      return reached();
    }, within);
  }

  async workedOnce(): Promise<number> {
    await Promise.all(
      this.#apps.map((app) =>
        this.unlessStopping(app, async () => {
          for (const job of [
            app.get(WorkChangeStacks),
            app.get(WorkAnswerGrades),
          ]) {
            await job.processDue();
            await job.idle();
          }
        }),
      ),
    );

    const claimed = await this.claims();

    for (const each of claimed) {
      await this.carriedOut(each);
    }

    return claimed.length;
  }

  /** One claim for a new sandbox, null when nothing waits for one. */
  async claimed(): Promise<Assignment | null> {
    const answer = await this.claimInto();

    return answer.status === 200 ? bodyOf<Assignment>(answer) : null;
  }

  asRunner(token: string, path: string, body: object): Test {
    return served(this.anyApp)
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  private claimInto(sandbox?: string) {
    return served(this.anyApp)
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${this.#poolToken}`)
      .send({ host: this.#host, image: IMAGE, sandbox });
  }

  /** The host reports the sandboxes it keeps, then claims once for a new one and once for each of them. */
  private async claims(): Promise<Assignment[]> {
    await this.reportedIn();

    const claimed = await Promise.all(
      [undefined, ...this.#sandboxes].map(async (sandbox) => {
        const answer = await this.claimInto(sandbox);

        return answer.status === 200 ? [bodyOf<Assignment>(answer)] : [];
      }),
    );

    for (const { sandboxId } of claimed.flat()) {
      if (sandboxId !== null) {
        this.#sandboxes.add(sandboxId);
      }
    }

    return claimed.flat();
  }

  private async carriedOut({ token, work }: Assignment): Promise<void> {
    const post = (path: string, body: object) =>
      served(this.anyApp)
        .post(path)
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    if (work.run) {
      const { id, attempt, spec } = work.run;

      await (spec.assist
        ? this.assisted(id, spec.assist, post)
        : this.built({ id, attempt }, token, post));
    } else if (work.check) {
      await this.checkedBy(work.check, post);
    } else if (work.diff) {
      const { diff, base } = await this.hands.pushed(work.diff);

      await post(`/api/push-diffs/${work.diff.diffId}/diff`, {
        diff,
        base,
      }).expect(204);
    }
  }

  private async built(
    { id: runId, attempt }: { readonly id: string; readonly attempt: number },
    token: string,
    post: (path: string, body: object) => ReturnType<typeof this.posting>,
  ): Promise<void> {
    const messages = bodyOf<{ position: number }[]>(
      await served(this.anyApp)
        .get(`/api/runs/${runId}/messages`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
    );

    if (messages.length > 0) {
      const upTo = Math.max(...messages.map((each) => each.position));

      await eventually(async () => {
        const { status } = await post(`/api/runs/${runId}/messages/ack`, {
          upTo,
        });
        return status === 204;
      });
    }

    const changes = await this.hands.changes(runId);
    const { endsEarly } = this.hands;
    const complete = () =>
      post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: this.hands.next(runId), note: 'Is this right?' },
        sessionId: `session_${runId}`,
      }).expect(204);
    const handingOver = Object.entries(changes).map(
      ([repository, { diff, base }]) =>
        () =>
          post(`/api/runs/${runId}/change-stacks`, {
            attempt,
            diff,
            base,
            repository,
          }),
    );

    if (endsEarly) {
      await Promise.all([...handingOver.map((each) => each()), complete()]);
      return;
    }

    for (const each of handingOver) {
      await each().expect(204);
    }

    await this.hands.handedOver(runId);
    await complete();
  }

  private async assisted(
    runId: string,
    assist: {
      readonly purpose: string;
      readonly files: Readonly<Record<string, string>>;
    },
    post: (path: string, body: object) => ReturnType<typeof this.posting>,
  ): Promise<void> {
    const submitted = async (
      results: readonly unknown[],
      key: string,
    ): Promise<void> => {
      for (const result of results) {
        const { status } = await post(`/api/runs/${runId}/assist-result`, {
          result,
        });
        this.submitted.push({ key, status });

        if (status === 200) {
          break;
        }
      }

      await post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
      });
    };

    if (assist.purpose === GRADING_PURPOSE) {
      return submitted([this.hands.grade()], GRADING_PURPOSE);
    }

    if (assist.purpose !== DRAFTING_PURPOSE) {
      throw new Error(`No session for ${assist.purpose} was expected`);
    }

    const [session] = await this.db
      .select({ key: schema.assistSession.key })
      .from(schema.assistSession)
      .where(eq(schema.assistSession.runId, runId));
    const drafting = {
      key: present(session).key,
      runId,
      hunks: hunksIn(assist.files['diff.md'] ?? ''),
      files: assist.files,
    };
    this.drafted.push(drafting);
    const finish = () =>
      submitted(this.hands.submissions(drafting), drafting.key);

    if (this.hands.keeps(drafting)) {
      this.kept.push({ drafting, finish });
      return;
    }

    await finish();
  }

  private async checkedBy(
    check: Check,
    post: (path: string, body: object) => ReturnType<typeof this.posting>,
  ): Promise<void> {
    const repository = present(this.repositories[check.repository ?? '']);
    const trees: Record<string, string> = {};
    const steps = [];

    let chosen: ReadonlySet<string> = new Set();

    for (const step of check.change.steps) {
      chosen = new Set([...(step.startsOver ? [] : chosen), ...step.hunks]);
      const tree = await repository.treeWith(
        addedUp(check.change.files, chosen),
      );
      const passed = await this.hands.passes(
        await repository.filesOf(tree),
        step.id,
        check.stackId,
      );
      trees[step.id] = tree;
      steps.push({
        step: step.id,
        passed,
        output: passed ? 'ok' : 'limits.yml: too few workers',
        durationMs: 5,
      });

      if (!passed && step.stopsOnFailure) {
        break;
      }
    }

    this.checked.push({ check, trees });
    await post(
      `/api/change-stacks/${check.stackId}/checks${check.recheck ? '?recheck=true' : ''}`,
      { steps },
    ).expect(204);
  }

  private posting(path: string) {
    return served(this.anyApp).post(path);
  }

  private async webhook(
    action: string,
    repository: string,
    number: number,
    {
      sender,
      ...pull
    }: {
      readonly head: object;
      readonly base?: object;
      readonly sender: object;
    },
  ): Promise<string> {
    const name = `${this.owner}/${repository}`;
    const url = `https://github.com/${name}/pull/${number}`;
    const at = new Date().toISOString();

    await this.anyApp.get<GitHubWebhooksPort>(GITHUB_WEBHOOKS).receive({
      headers: { 'x-github-event': 'pull_request' },
      body: {
        action,
        installation: { id: this.#installation },
        repository: {
          id: number,
          full_name: name,
          html_url: `https://github.com/${name}`,
        },
        pull_request: {
          id: number,
          number,
          html_url: url,
          title: 'Drain the queue',
          body: null,
          state: 'open',
          merged: false,
          user: { login: 'ada', type: 'User' },
          created_at: at,
          updated_at: at,
          additions: 10,
          deletions: 2,
          changed_files: 1,
          ...pull,
        },
        sender,
      },
      raw: null,
    });

    return url;
  }

  private async unlessStopping(
    app: INestApplication,
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      if (!this.#stopping.has(app)) {
        throw error;
      }
    }
  }

  private controlPlane(
    sharingDatabaseOf?: INestApplication,
  ): Promise<INestApplication> {
    const comments = new GitHubPullRequestComments(
      {
        credential: async () => ({
          username: 'x-access-token',
          password: 'flow',
        }),
      },
      this.#github.fetch,
    );

    return openApp(
      (module) =>
        this.#overriding(
          module.overrideProvider(PULL_REQUEST_COMMENTS).useValue(comments),
        ),
      {
        env: { SPOTLIGHT_LONG_POLL_MS: 100 },
        ...(sharingDatabaseOf ? { sharingDatabaseOf } : {}),
      },
    );
  }

  /** The host loses the sandboxes it keeps, so it claims no more for them. */
  sandboxesGone(): void {
    this.#sandboxes.clear();
  }

  private async reportedIn(): Promise<void> {
    const answer = await served(this.anyApp)
      .put(`/api/hosts/${this.#host}`)
      .set('Authorization', `Bearer ${this.#poolToken}`)
      .send({
        bootId: 'boot_1',
        name: 'flow-box',
        release: '0.1.0',
        containerRuntime: 'docker',
        capacity: 1_000,
        running: [],
        sandboxes: [...this.#sandboxes].map((id) => ({ id })),
        images: [
          {
            image: IMAGE,
            isDefault: true,
            harnesses: [{ id: 'claude-code', models: [] }],
          },
        ],
      })
      .expect(200);

    for (const id of bodyOf<{ drain: string[] }>(answer).drain) {
      this.#sandboxes.delete(id);
    }
  }

  private async lineAdded(): Promise<void> {
    const workspaceId = this.team.workspaceId.value;
    const lineId = this.#line;

    await this.db.insert(schema.line).values({
      id: lineId,
      workspaceId,
      teamId: this.team.teamId.value,
      key: 'delivery',
      name: 'Delivery',
    });
    await this.db.insert(schema.lineRepository).values(
      Object.keys(this.repositories).map((name) => ({
        lineId,
        repository: `${this.owner}/${name}`,
        setup: 'npm ci',
      })),
    );
    await insertStations(this.db, [
      {
        id: this.#backlog,
        workspaceId,
        lineId,
        key: 'backlog',
        name: 'Backlog',
        position: 0,
        kind: 'backlog',
      },
      {
        id: this.#build,
        workspaceId,
        lineId,
        key: 'build',
        name: 'Build',
        position: 1,
        kind: 'work',
        harness: 'claude-code',
        agentPrompt: 'Build it.',
        diffs: true,
        check: 'npm test',
      },
      {
        id: this.#polish,
        workspaceId,
        lineId,
        key: 'polish',
        name: 'Polish',
        position: 2,
        kind: 'work',
        harness: 'claude-code',
        agentPrompt: 'Polish it.',
        diffs: true,
        check: 'npm test',
      },
      {
        id: randomUUID(),
        workspaceId,
        lineId,
        key: 'completed',
        name: 'Completed',
        position: 3,
        kind: 'completed',
      },
    ]);
    await this.db
      .insert(schema.stationRoute)
      .values({ stationId: this.#build, toStationId: this.#polish });
  }
}
