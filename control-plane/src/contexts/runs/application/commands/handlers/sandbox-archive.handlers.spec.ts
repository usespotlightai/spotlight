import type {
  AuthenticatedSandbox,
  SandboxesPort,
} from '@runners/application/ports/sandboxes.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { CompleteSandboxArchiveHandler } from '@runs/application/commands/handlers/complete-sandbox-archive.handler';
import { GrantSandboxArchiveHandler } from '@runs/application/commands/handlers/grant-sandbox-archive.handler';
import { GrantWorkingCopyArchiveHandler } from '@runs/application/commands/handlers/grant-working-copy-archive.handler';
import {
  CompleteSandboxArchiveCommand,
  GrantSandboxArchiveCommand,
  GrantWorkingCopyArchiveCommand,
} from '@runs/application/commands/working-copy-archive.commands';
import { StoredSandboxArchiveHandler } from '@runs/application/queries/handlers/stored-sandbox-archive.handler';
import { StoredSandboxArchiveQuery } from '@runs/application/queries/stored-working-copy-archive.query';
import { ArchiveGrants } from '@runs/application/services/archive-grants.service';
import { RestoredArchives } from '@runs/application/services/restored-archives.service';
import { SandboxArchives } from '@runs/application/services/sandbox-archives.service';
import {
  aLeasedRun,
  holding,
  InMemoryArchiveStore,
  InMemoryArchives,
  runsOf,
} from '@runs/application/services/working-copy-archives.fake-spec';
import {
  GRANTED_AT,
  SHA256,
  storedAs,
} from '@runs/domain/aggregates/working-copy-archive.fake-spec';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { describe, expect, it } from 'vitest';

const TOKEN = 'sandbox-token';

const setUp = (
  sandbox: AuthenticatedSandbox = {
    open: true,
    id: 'sandbox_1',
    workspaceId: 'ws_1',
    key: 'requester/subject-task_1',
  },
) => {
  const sandboxes = new SandboxArchives(
    partial<SandboxesPort>({
      authenticate: async (token: string | undefined) =>
        token === TOKEN ? sandbox : null,
    }),
  );
  const archives = new InMemoryArchives();
  const store = new InMemoryArchiveStore();
  let issued = 0;
  const ids = { generate: () => `archive_${++issued}` };
  const clock = { now: () => GRANTED_AT, sleep: async () => {} };
  const grants = new ArchiveGrants(
    archives,
    store,
    holding('requester'),
    ids,
    clock,
  );
  const restored = new RestoredArchives(archives, store);
  const stores: WorkingCopyStoresPort = {
    ofRunner: async () => null,
    ofSandbox: async () => null,
    ofWorkspace: async () => WorkingCopyRequirement.spotlight(),
    keptIn: async () => [],
  };

  return {
    archives,
    store,
    grant: new GrantSandboxArchiveHandler(sandboxes, grants, restored, stores),
    complete: new CompleteSandboxArchiveHandler(sandboxes, archives, grants),
    read: new StoredSandboxArchiveHandler(sandboxes, restored),
    grantForRun: new GrantWorkingCopyArchiveHandler(
      runsOf(aLeasedRun()),
      grants,
      restored,
      stores,
    ),
  };
};

describe('archiving a sandbox’s working copy with its own token', () => {
  it('grants an archive to the sandbox, for the task its key names', async () => {
    const { grant, archives } = setUp();

    await expect(
      grant.execute(
        new GrantSandboxArchiveCommand('sandbox_1', TOKEN, {
          kind: 'tar',
          size: 1_024,
          sha256: SHA256,
        }),
      ),
    ).resolves.toMatchObject({ id: 'archive_1' });

    const granted = archives.stored.get('archive_1');
    expect(granted?.grantedForSandbox(SandboxId.of('sandbox_1'))).toBe(true);
    expect(granted?.workingCopyKey.value).toBe('requester/subject-task_1');
  });

  it('grants nothing for a wrong token, or for another sandbox', async () => {
    const { grant } = setUp();

    await expect(
      grant.execute(
        new GrantSandboxArchiveCommand('sandbox_1', 'stolen', {
          kind: 'tar',
          size: 1_024,
          sha256: SHA256,
        }),
      ),
    ).resolves.toBeNull();
    await expect(
      grant.execute(
        new GrantSandboxArchiveCommand('sandbox_2', TOKEN, {
          kind: 'tar',
          size: 1_024,
          sha256: SHA256,
        }),
      ),
    ).resolves.toBeNull();
    await expect(
      grant.execute(
        new GrantSandboxArchiveCommand('sandbox_1', undefined, {
          kind: 'tar',
          size: 1_024,
          sha256: SHA256,
        }),
      ),
    ).resolves.toBeNull();
  });

  it('rejects a sandbox of no task or chat', async () => {
    for (const key of [null, 'replays/replay-run_9']) {
      const { grant, archives } = setUp({
        open: true,
        id: 'sandbox_1',
        workspaceId: 'ws_1',
        key,
      });

      await expect(
        grant.execute(
          new GrantSandboxArchiveCommand('sandbox_1', TOKEN, {
            kind: 'tar',
            size: 1_024,
            sha256: SHA256,
          }),
        ),
      ).rejects.toThrow(ApplicationError);
      expect(archives.stored.size).toBe(0);
    }
  });

  it('completes the sandbox’s archive, and the next sandbox of the key restores it', async () => {
    const { grant, complete, read, store } = setUp();

    await grant.execute(
      new GrantSandboxArchiveCommand('sandbox_1', TOKEN, {
        kind: 'tar',
        size: 1_024,
        sha256: SHA256,
      }),
    );
    store.uploaded.set('archive_1', storedAs(1_024));

    await expect(
      complete.execute(
        new CompleteSandboxArchiveCommand('sandbox_1', TOKEN, 'archive_1'),
      ),
    ).resolves.toBe(true);
    await expect(
      read.execute(new StoredSandboxArchiveQuery('sandbox_1', TOKEN)),
    ).resolves.toEqual({
      known: true,
      archive: {
        id: 'archive_1',
        url: 'https://storage.test/get/archive_1',
        size: 1_024,
        sha256: SHA256,
      },
    });
  });

  it('restores the newest archive of the key, also one a run left', async () => {
    const { grantForRun, read, archives, store } = setUp();

    await grantForRun.execute(
      new GrantWorkingCopyArchiveCommand('run_1', 'runner_1', {
        kind: 'tar',
        size: 1_024,
        sha256: SHA256,
      }),
    );
    store.uploaded.set('archive_1', storedAs(1_024));
    const granted = archives.stored.get('archive_1');
    if (granted) {
      archives.stored.set(
        'archive_1',
        granted.complete(storedAs(1_024), GRANTED_AT),
      );
    }

    await expect(
      read.execute(new StoredSandboxArchiveQuery('sandbox_1', TOKEN)),
    ).resolves.toMatchObject({ known: true, archive: { id: 'archive_1' } });
  });

  it('completes no archive granted to a run or another sandbox', async () => {
    const { grantForRun, complete } = setUp();

    await grantForRun.execute(
      new GrantWorkingCopyArchiveCommand('run_1', 'runner_1', {
        kind: 'tar',
        size: 1_024,
        sha256: SHA256,
      }),
    );

    await expect(
      complete.execute(
        new CompleteSandboxArchiveCommand('sandbox_1', TOKEN, 'archive_1'),
      ),
    ).resolves.toBe(false);
  });

  it('tells a sandbox with nothing to restore to start empty, and an unknown one nothing', async () => {
    const { read } = setUp();

    await expect(
      read.execute(new StoredSandboxArchiveQuery('sandbox_1', TOKEN)),
    ).resolves.toEqual({ known: true, archive: null });
    await expect(
      read.execute(new StoredSandboxArchiveQuery('sandbox_1', 'stolen')),
    ).resolves.toEqual({ known: false });
  });
});
