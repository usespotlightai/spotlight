import { GenerateRunChangeStackCommand } from '@change-review/application/commands/generate-run-change-stack.command';
import { GenerateRunChangeStackHandler } from '@change-review/application/commands/handlers/generate-run-change-stack.handler';
import type { WorkPort } from '@change-review/application/ports/work.port';
import type { GenerateChangeStack } from '@change-review/application/services/generate-change-stack.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  type CheckingPlan,
  CheckRequest,
} from '@change-review/domain/value-objects/check-request.vo';
import { RunAttempt } from '@change-review/domain/value-objects/run-attempt.vo';
import type { RunLeasesPort } from '@runs/application/ports/run-leases.port';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const RUN = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

const generating = (
  over: {
    claimed?: boolean;
    checking?: CheckingPlan | null;
    trial?: boolean;
    repositories?: Repository[];
  } = {},
) => {
  const begin = vi.fn(async () => partial<ChangeStack>({}));

  const work = {
    run: async () => ({
      id: RunId.of(RUN),
      workspaceId: WorkspaceId.of('ws_1'),
      taskId: over.trial ? null : TaskId.of('task_1'),
      checking: over.checking ?? null,
      working: true,
      attempt: 1,
      orderedAt: null,
      decisions: false,
      trial: over.trial === true,
      isolated: over.trial === true,
      checkouts: 1,
      placement: RunnerPlacement.anywhere(),
    }),
    commitsOfTurn: async () => null,
    teamOfRun: async () => TeamId.of('team_1'),
    repositoriesOfRun: async () =>
      over.repositories ?? [
        Repository.of('acme/widgets'),
        Repository.of('acme/gadgets'),
      ],
    task: async () => null,
    taskWithPullRequest: async () => null,
  } satisfies WorkPort;

  return {
    handler: new GenerateRunChangeStackHandler(
      work,
      partial<RunLeasesPort>({
        claimedBy: async () => over.claimed !== false,
      }),
      partial<GenerateChangeStack>({ begin }),
    ),
    begin,
  };
};

const handed = (repository: string | null = 'widgets', attempt = 1) =>
  new GenerateRunChangeStackCommand(
    RUN,
    'runner_1',
    attempt,
    'diff --git a/a.ts b/a.ts',
    repository,
    null,
    ['spotlight-egress:KEY'],
  );

const placement = RunnerPlacement.anywhere().in(
  RunnerImage.of('ghcr.io/acme/widgets:1'),
);

const checking: CheckingPlan = {
  command: 'npm test',
  setups: new Map([
    ['widgets', 'npm ci'],
    ['gadgets', 'pnpm install'],
  ]),
  placement,
};

describe('GenerateRunChangeStackHandler', () => {
  it('generates what the run left behind, with the station’s check to run on it', async () => {
    const { handler, begin } = generating({ checking });

    await handler.execute(handed());

    expect(begin).toHaveBeenCalledWith(
      {
        attempt: RunAttempt.of({ id: RunId.of(RUN), attempt: 1 }, 1),
        taskId: TaskId.of('task_1'),
        teamOfRun: null,
        trial: false,
        checkouts: 1,
        workspaceId: WorkspaceId.of('ws_1'),
      },
      {
        diff: 'diff --git a/a.ts b/a.ts',
        redacted: ['spotlight-egress:KEY'],
        owner: 'acme',
        repository: 'widgets',
        base: null,
        request: CheckRequest.of('npm test', 'npm ci', placement),
      },
    );
  });

  it('prepares the check with the setup of the repository the diff came from', async () => {
    const { handler, begin } = generating({ checking });

    await handler.execute(handed('gadgets'));

    expect(begin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        request: CheckRequest.of('npm test', 'pnpm install', placement),
      }),
    );
  });

  it('checks without a setup when the repository declares none', async () => {
    const { handler, begin } = generating({
      checking,
      repositories: [Repository.of('acme/widgets')],
    });

    await handler.execute(handed(null));

    expect(begin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        request: CheckRequest.of('npm test', null, placement),
      }),
    );
  });

  it('stores the owner and name of the only repository of the line when the runner names none', async () => {
    const { handler, begin } = generating({
      repositories: [Repository.of('acme/widgets')],
    });

    await handler.execute(handed(null));

    expect(begin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ owner: 'acme', repository: 'widgets' }),
    );
  });

  it('generates nothing when the repository is not one of the line', async () => {
    const { handler, begin } = generating();

    await expect(handler.execute(handed('other'))).rejects.toThrow(
      ApplicationError,
    );
    expect(begin).not.toHaveBeenCalled();
  });

  it('generates nothing when the runner names no repository and the line has several', async () => {
    const { handler, begin } = generating();

    await expect(handler.execute(handed(null))).rejects.toThrow(
      ApplicationError,
    );
    expect(begin).not.toHaveBeenCalled();
  });

  it('requests no check when the station has none', async () => {
    const { handler, begin } = generating({ checking: null });

    await handler.execute(handed());

    expect(begin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ request: null }),
    );
  });

  it('requests no check when the station’s check command is blank', async () => {
    const { handler, begin } = generating({
      checking: { ...checking, command: '   ' },
    });

    await handler.execute(handed());

    expect(begin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ request: null }),
    );
  });

  it('generates nothing for a run this runner did not work', async () => {
    const { handler, begin } = generating({ claimed: false });

    await expect(handler.execute(handed())).rejects.toThrow(ApplicationError);
    expect(begin).not.toHaveBeenCalled();
  });

  it.each([0, 2, 1.5, Number.NaN])(
    'generates nothing for attempt %s of a run attempted once',
    async (attempt) => {
      const { handler, begin } = generating();

      await expect(handler.execute(handed('widgets', attempt))).rejects.toThrow(
        ApplicationError,
      );
      expect(begin).not.toHaveBeenCalled();
    },
  );

  it('generates a trial’s change as the trial’s own, with the check its run was dispatched with', async () => {
    const { handler, begin } = generating({ checking, trial: true });

    await handler.execute(handed());

    expect(begin).toHaveBeenCalledWith(
      {
        attempt: RunAttempt.of({ id: RunId.of(RUN), attempt: 1 }, 1),
        taskId: null,
        teamOfRun: TeamId.of('team_1'),
        trial: true,
        checkouts: 1,
        workspaceId: WorkspaceId.of('ws_1'),
      },
      expect.objectContaining({
        request: CheckRequest.of('npm test', 'npm ci', placement),
      }),
    );
  });
});
