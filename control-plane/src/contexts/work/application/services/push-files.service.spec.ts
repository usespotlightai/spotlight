import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LaterPushHook } from '@work/application/services/later-push-hook';
import { PushFiles } from '@work/application/services/push-files.service';
import type { RunWork } from '@work/application/services/run-work';
import type { RunWorks } from '@work/application/services/run-works.service';
import { WorkNotLeasedError } from '@work/domain/exceptions/work-not-leased.error';
import { FilesOfPush } from '@work/domain/value-objects/files-of-push.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { describe, expect, it, vi } from 'vitest';

const REF = 'refs/heads/fix/queue';
const PUSHED = {
  ref: REF,
  from: 'a'.repeat(40),
  to: 'b'.repeat(40),
  keepsCommits: true,
};
const LISTED = { ...PUSHED, files: ['a.ts'], adds: true, complete: true };
const PUSH = {
  runId: RunId.of('run_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  repository: Repository.of('acme/api'),
  updates: [
    RefUpdate.of({
      ref: REF,
      from: PUSHED.from,
      to: PUSHED.to,
      rewrites: false,
    }),
  ],
};

const setUp = (work: Partial<RunWork> | null = {}) => {
  const wanted = vi.fn<LaterPushHook['wanted']>(async () => [
    { ref: REF, base: 'c'.repeat(40) },
  ]);
  const told = vi.fn<LaterPushHook['told']>(async () => {});
  const pushRefusal = vi.fn<RunWork['pushRefusal']>(async () => null);

  return {
    wanted,
    told,
    pushRefusal,
    files: new PushFiles(
      partial<RunWorks>({
        workLeasedBy: async () =>
          work &&
          partial<RunWork>({
            workspaceId: PUSH.workspaceId,
            limitsPushes: true,
            repositoryNamed: async () => PUSH.repository,
            pushRefusal,
            ...work,
          }),
      }),
      partial<LaterPushHook>({ wanted, told }),
    ),
  };
};

describe('the files of a push', () => {
  it('are wanted and told for the repository and branches of the run', async () => {
    const { files, wanted, told } = setUp();

    expect(await files.wanted('run_1', 'runner_1', 'api', [PUSHED])).toEqual([
      { ref: REF, base: 'c'.repeat(40) },
    ]);
    await files.told('run_1', 'runner_1', 'api', [LISTED]);

    expect(wanted).toHaveBeenCalledWith(PUSH);
    expect(told).toHaveBeenCalledWith(
      PUSH,
      new Map([[REF, FilesOfPush.listed(LISTED)]]),
    );
  });

  it('are taken only from the runner that holds the run', async () => {
    const { files, told } = setUp(null);

    await expect(
      files.wanted('run_1', 'runner_2', 'api', [PUSHED]),
    ).rejects.toThrow(WorkNotLeasedError);
    await expect(
      files.told('run_1', 'runner_2', 'api', [LISTED]),
    ).rejects.toThrow(WorkNotLeasedError);
    expect(told).not.toHaveBeenCalled();
  });

  it.each([
    ['a run whose pushes have no limits', { limitsPushes: false }],
    [
      'a repository that is not the run’s',
      { repositoryNamed: async () => null },
    ],
    ['a push Spotlight refuses anyway', { pushRefusal: async () => 'No.' }],
  ] satisfies [string, Partial<RunWork>][])(
    'interest no hook for %s',
    async (_which, work) => {
      const { files, wanted, told } = setUp(work);

      expect(await files.wanted('run_1', 'runner_1', 'api', [PUSHED])).toEqual(
        [],
      );
      await files.told('run_1', 'runner_1', 'api', [LISTED]);

      expect(wanted).not.toHaveBeenCalled();
      expect(told).not.toHaveBeenCalled();
    },
  );

  it('count as a push that rewrites when the runner says commits are dropped', async () => {
    const { files, pushRefusal } = setUp();

    await files.wanted('run_1', 'runner_1', 'api', [
      { ...PUSHED, keepsCommits: false },
    ]);

    expect(pushRefusal.mock.calls[0]?.[1][0]?.rewrites).toBe(true);
  });
});
