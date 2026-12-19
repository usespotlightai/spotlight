import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ReconciledOpening } from '@work/application/dto/pull-request.dto';
import type { TaskToolContext } from '@work/application/ports/integration-tools.port';
import type { OpenPullRequest } from '@work/application/services/open-pull-request.service';
import { PullRequestToolUse } from '@work/application/services/pull-request.tool-use';
import { InvalidPullRequestTitleError } from '@work/domain/exceptions/invalid-pull-request-title.error';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { InvalidTaskTitleError } from '@work/domain/exceptions/invalid-task-title.error';
import { InvalidToolInputError } from '@work/domain/exceptions/invalid-tool-input.error';
import {
  builtInTool,
  PULL_REQUEST,
} from '@work/domain/value-objects/built-in-tools';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { describe, expect, it } from 'vitest';

type PullRequestFor = Parameters<OpenPullRequest['open']>[0];
type PullRequestInput = Parameters<OpenPullRequest['open']>[1];

const CONTEXT: TaskToolContext = {
  kind: 'task',
  runId: RunId.of('run_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  taskId: TaskId.of('task_1'),
  stationId: StationId.of('station_1'),
  requester: null,
};

const using = (refused: string | null = null) => {
  const opened: { target: PullRequestFor; input: PullRequestInput }[] = [];
  const opening = partial<OpenPullRequest>({
    open: async (target: PullRequestFor, wanted: PullRequestInput) => {
      opened.push({ target, input: wanted });
      return { url: 'https://github.com/acme/widgets/pull/7' };
    },
  });

  const rests: { title: string; pullRequest: string }[] = [];
  const proposer = {
    proposeRest: async (
      _context: TaskToolContext,
      rest: { title: TaskTitle; pullRequest: string },
    ) => {
      if (refused !== null) {
        throw new InvalidTaskProposalError(refused);
      }
      rests.push({ title: rest.title.value, pullRequest: rest.pullRequest });
      return 2;
    },
  };

  return { opened, rests, tool: new PullRequestToolUse(opening, proposer) };
};

const DECLARED = builtInTool(PULL_REQUEST)?.declared;

describe('PullRequestToolUse', () => {
  it('is the pull-request tool', () => {
    expect(using().tool.tool.value).toBe('pull-request');
  });

  it('opens one for the task, from what the agent handed over, and answers with where it is', async () => {
    const { tool, opened } = using();

    await expect(
      tool.call(
        CONTEXT,
        ToolInputs.of({
          title: '  Fix the queue ',
          body: 'What it does.',
          repository: ' api ',
        }),
      ),
    ).resolves.toEqual({ url: 'https://github.com/acme/widgets/pull/7' });

    expect(opened).toEqual([
      {
        target: {
          runId: CONTEXT.runId,
          taskId: CONTEXT.taskId,
          stationId: CONTEXT.stationId,
        },
        input: {
          title: PullRequestTitle.of('Fix the queue'),
          body: 'What it does.',
          repository: 'api',
        },
      },
    ]);
  });

  it('names no body or repository where the agent named none', async () => {
    const { tool, opened } = using();

    await tool.call(CONTEXT, ToolInputs.of({ title: 'Fix the queue' }));

    expect(opened[0]?.input).toEqual({
      title: PullRequestTitle.of('Fix the queue'),
      body: null,
      repository: null,
    });
  });

  it('takes nothing without something to call it', () => {
    expect(() => DECLARED?.accept({ body: 'x' })).toThrow(
      InvalidToolInputError,
    );
    expect(() => DECLARED?.accept({ title: '  ' })).toThrow(/needs title/);
  });

  it('opens nothing for a blank title', async () => {
    const { tool, opened } = using();

    await expect(
      tool.call(CONTEXT, ToolInputs.of({ title: '   ' })),
    ).rejects.toThrow(InvalidPullRequestTitleError);
    expect(opened).toEqual([]);
  });

  it('proposes the rest of a task it opens only part of, and says so (R8-11)', async () => {
    const { tool, rests } = using();

    await expect(
      tool.call(
        CONTEXT,
        ToolInputs.of({
          title: 'web: show times in a chosen zone',
          rest: '  CLI: --tz and TIDEPOOL_TZ ',
        }),
      ),
    ).resolves.toEqual({
      url: 'https://github.com/acme/widgets/pull/7',
      rest: {
        proposal: 2,
        next: expect.stringContaining('blocked by this one') as unknown,
      },
    });
    expect(rests).toEqual([
      {
        title: 'CLI: --tz and TIDEPOOL_TZ',
        pullRequest: 'https://github.com/acme/widgets/pull/7',
      },
    ]);
  });

  it('proposes nothing where no rest is named', async () => {
    const { tool, rests } = using();

    await tool.call(
      CONTEXT,
      ToolInputs.of({ title: 'Fix the queue', rest: ' ' }),
    );

    expect(rests).toEqual([]);
  });

  it('opens nothing for a rest it cannot title', async () => {
    const { tool, opened } = using();

    await expect(
      tool.call(
        CONTEXT,
        ToolInputs.of({ title: 'Fix the queue', rest: 'x'.repeat(1000) }),
      ),
    ).rejects.toThrow(InvalidTaskTitleError);
    expect(opened).toEqual([]);
  });

  it('says why the rest was not proposed, without failing the pull request it opened', async () => {
    const { tool, opened } = using(
      'Only the run working task task_1 can propose tasks.',
    );

    await expect(
      tool.call(
        CONTEXT,
        ToolInputs.of({ title: 'Fix the queue', rest: 'CLI' }),
      ),
    ).resolves.toEqual({
      url: 'https://github.com/acme/widgets/pull/7',
      rest: {
        notProposed: 'Only the run working task task_1 can propose tasks.',
      },
    });
    expect(opened).toHaveLength(1);
  });
  it('tells the agent in one sentence when GitHub’s API limit holds its pull request, and to hand over as usual', async () => {
    const held = new PullRequestToolUse(
      partial<OpenPullRequest>({
        open: async () => ({
          heldUntil: new Date('2026-12-12T01:22:00.000Z'),
        }),
      }),
      { proposeRest: async () => 2 },
    );

    await expect(
      held.call(CONTEXT, ToolInputs.of({ title: 'Fix the queue' })),
    ).resolves.toEqual({
      held: "GitHub's API limit resets at 01:22 UTC; Spotlight opens this pull request then, so hand over as usual.",
    });
    await expect(
      held.call(
        CONTEXT,
        ToolInputs.of({ title: 'Fix the queue', rest: 'The docs' }),
      ),
    ).resolves.toMatchObject({
      rest: { notProposed: 'The pull request is not open yet.' },
    });
  });

  describe('an opening whose outcome Spotlight did not learn (R11-P2-96)', () => {
    const STARTED_AT = new Date('2026-09-29T09:00:00.000Z');
    const URL_7 = 'https://github.com/acme/widgets/pull/7';

    const reconciling = (found: () => Promise<ReconciledOpening>) => {
      const asked: {
        target: PullRequestFor;
        input: Pick<PullRequestInput, 'title' | 'repository'>;
        startedAt: Date;
      }[] = [];
      const rests: string[] = [];
      const tool = new PullRequestToolUse(
        partial<OpenPullRequest>({
          reconcile: async (
            target: PullRequestFor,
            input: Pick<PullRequestInput, 'title' | 'repository'>,
            startedAt: Date,
          ) => {
            asked.push({ target, input, startedAt });
            return found();
          },
        }),
        {
          proposeRest: async (_context, rest) => {
            rests.push(rest.title.value);
            return 2;
          },
        },
      );

      return { tool, asked, rests };
    };

    it('took effect where Spotlight’s app opened it, and answers as the call would have', async () => {
      const { tool, asked } = reconciling(async () => ({
        kind: 'opened',
        url: URL_7,
      }));

      await expect(
        tool.reconcile(
          CONTEXT,
          ToolInputs.of({ title: ' Fix the queue ', repository: ' api ' }),
          STARTED_AT,
        ),
      ).resolves.toEqual({ kind: 'took-effect', output: { url: URL_7 } });
      expect(asked).toEqual([
        {
          target: {
            runId: CONTEXT.runId,
            taskId: CONTEXT.taskId,
            stationId: CONTEXT.stationId,
          },
          input: {
            title: PullRequestTitle.of('Fix the queue'),
            repository: 'api',
          },
          startedAt: STARTED_AT,
        },
      ]);
    });

    it('proposes the rest the agent handed over once it took effect', async () => {
      const { tool, rests } = reconciling(async () => ({
        kind: 'opened',
        url: URL_7,
      }));

      await expect(
        tool.reconcile(
          CONTEXT,
          ToolInputs.of({ title: 'Fix the queue', rest: 'Fix the docs' }),
          STARTED_AT,
        ),
      ).resolves.toMatchObject({
        kind: 'took-effect',
        output: { url: URL_7, rest: { proposal: 2 } },
      });
      expect(rests).toEqual(['Fix the docs']);
    });

    it('took no effect where nothing opened, and stays unknown where GitHub does not tell', async () => {
      const none = reconciling(async () => ({ kind: 'not-opened' }));
      const unknown = reconciling(async () => ({ kind: 'unknown' }));
      const inputs = ToolInputs.of({ title: 'Fix the queue' });

      await expect(
        none.tool.reconcile(CONTEXT, inputs, STARTED_AT),
      ).resolves.toEqual({ kind: 'no-effect' });
      await expect(
        unknown.tool.reconcile(CONTEXT, inputs, STARTED_AT),
      ).resolves.toEqual({ kind: 'unknown' });
    });

    it('stays unknown while GitHub cannot be reached', async () => {
      const { tool } = reconciling(async () => {
        throw new GitHubUnansweredError('GET /pulls', new Error('timeout'));
      });

      await expect(
        tool.reconcile(
          CONTEXT,
          ToolInputs.of({ title: 'Fix the queue' }),
          STARTED_AT,
        ),
      ).resolves.toEqual({ kind: 'unknown' });
    });

    it('throws what is not GitHub', async () => {
      const { tool } = reconciling(async () => {
        throw new Error('the database is down');
      });

      await expect(
        tool.reconcile(
          CONTEXT,
          ToolInputs.of({ title: 'Fix the queue' }),
          STARTED_AT,
        ),
      ).rejects.toThrow('the database is down');
    });
  });
});
