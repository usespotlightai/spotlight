import {
  type ArchiveFacts,
  type HolderState,
  WorkingCopyArchive,
} from '@runs/domain/aggregates/working-copy-archive.aggregate';
import {
  aCompletedArchive,
  aCompletedChatArchive,
  anArchive,
  later,
  SHA256,
  storedAs,
} from '@runs/domain/aggregates/working-copy-archive.fake-spec';
import { InvalidStartingPointError } from '@runs/domain/exceptions/invalid-starting-point.error';
import { InvalidWorkingCopyArchiveTransitionError } from '@runs/domain/exceptions/invalid-working-copy-archive-transition.error';
import { InvalidWorkingCopyArchiveError } from '@runs/domain/exceptions/invalid-working-copy-archive.error';
import { WorkingCopyArchiveNotUploadedError } from '@runs/domain/exceptions/working-copy-archive-not-uploaded.error';
import { ArchiveDigest } from '@runs/domain/value-objects/archive-digest.vo';
import { ArchiveGrantee } from '@runs/domain/value-objects/archive-grantee.vo';
import {
  StoreSnapshot,
  SpotlightStorage,
} from '@runs/domain/value-objects/archive-location.vo';
import { ArchiveSize } from '@runs/domain/value-objects/archive-size.vo';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const carryingOn: HolderState = {
  released: false,
  changedAt: later(0),
};

const conversing: HolderState = {
  released: false,
  changedAt: later(0),
};

const owned: ArchiveFacts = {
  holder: carryingOn,
  supersededAt: null,
  olderStored: false,
  lastStartedFromAt: null,
  pinned: false,
};

const factsOf = (holder: HolderState): ArchiveFacts => ({
  holder,
  supersededAt: null,
  olderStored: false,
  lastStartedFromAt: null,
  pinned: false,
});

const finished = factsOf({
  released: true,
  changedAt: later(2 * DAY),
});

const leftItsConversation = factsOf({
  released: true,
  changedAt: later(2 * DAY),
});

describe('WorkingCopyArchive', () => {
  it('is granted to one run, and waits to be completed', () => {
    const archive = anArchive({ run: 'run_7' });

    expect(archive.grantedFor(RunId.of('run_7'))).toBe(true);
    expect(archive.grantedFor(RunId.of('run_8'))).toBe(false);
    expect(archive.isCompleted).toBe(false);
  });

  it('is granted only for work that carries on in a later run', () => {
    const granted = (
      part: Partial<Parameters<typeof WorkingCopyArchive.grant>[0]>,
    ) =>
      WorkingCopyArchive.grant({
        id: WorkingCopyArchiveId.of('archive_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        workingCopyKey: WorkingCopyKey.of('requester', 'conversation-chat_1'),
        held: true,
        grantee: ArchiveGrantee.run(RunId.of('run_1')),
        location: SpotlightStorage.of(
          ArchiveSize.of(1_024),
          ArchiveDigest.of(SHA256),
        ),
        at: later(0),
        ...part,
      });

    expect(() => granted({ workingCopyKey: null })).toThrow(
      InvalidWorkingCopyArchiveError,
    );
    expect(() => granted({ held: false })).toThrow(
      InvalidWorkingCopyArchiveError,
    );
    expect(granted({}).isCompleted).toBe(false);
  });

  it('is completed once storage has exactly what was granted', () => {
    const completed = anArchive().complete(storedAs(1_024), later(5_000));

    expect(completed.isCompleted).toBe(true);
    expect(completed.completedAt).toEqual(later(5_000));
  });

  it('cannot be completed when nothing was uploaded, or something else was', () => {
    expect(() => anArchive().complete(null, later(0))).toThrow(
      WorkingCopyArchiveNotUploadedError,
    );
    expect(() => anArchive().complete(storedAs(2_048), later(0))).toThrow(
      WorkingCopyArchiveNotUploadedError,
    );
    expect(() =>
      anArchive().complete(storedAs(1_024, 'b'.repeat(64)), later(0)),
    ).toThrow(WorkingCopyArchiveNotUploadedError);
  });

  it('stays as it was completed when completed again', () => {
    const completed = aCompletedArchive();

    expect(completed.complete(null, later(DAY))).toBe(completed);
  });

  it('is removed a day after it was granted, if it was never completed', () => {
    const waiting = anArchive();

    expect(waiting.removableAt(later(DAY - 1), owned)).toBe(false);
    expect(waiting.removableAt(later(DAY), owned)).toBe(true);
  });

  it('is stored while the task or chat it belongs to carries on', () => {
    expect(aCompletedArchive().removableAt(later(365 * DAY), owned)).toBe(
      false,
    );
  });

  it('is removed at once when the task or chat it belongs to is gone', () => {
    expect(
      aCompletedArchive().removableAt(later(1), {
        holder: null,
        supersededAt: null,
        olderStored: false,
        lastStartedFromAt: null,
        pinned: false,
      }),
    ).toBe(true);
  });

  it('is removed an hour after a newer archive of the same work is completed', () => {
    const facts = { ...owned, supersededAt: later(DAY) };

    expect(aCompletedArchive().removableAt(later(DAY + HOUR - 1), facts)).toBe(
      false,
    );
    expect(aCompletedArchive().removableAt(later(DAY + HOUR), facts)).toBe(
      true,
    );
  });

  it('is stored for a week after its task finished, counted from whichever came last', () => {
    expect(aCompletedArchive().removableAt(later(9 * DAY - 1), finished)).toBe(
      false,
    );
    expect(aCompletedArchive().removableAt(later(9 * DAY), finished)).toBe(
      true,
    );

    const completedLater = anArchive().complete(
      storedAs(1_024),
      later(3 * DAY),
    );

    expect(completedLater.removableAt(later(9 * DAY), finished)).toBe(false);
    expect(completedLater.removableAt(later(10 * DAY), finished)).toBe(true);
  });

  it('is stored for as long as its task is unfinished, however long ago it last changed', () => {
    expect(
      aCompletedArchive().removableAt(
        later(365 * DAY),
        factsOf({ ...carryingOn, changedAt: later(2 * DAY) }),
      ),
    ).toBe(false);
  });

  it('is stored while its chat converses, and for a week after it left its conversation', () => {
    expect(
      aCompletedChatArchive().removableAt(
        later(365 * DAY),
        factsOf(conversing),
      ),
    ).toBe(false);
    expect(
      aCompletedChatArchive().removableAt(
        later(9 * DAY - 1),
        leftItsConversation,
      ),
    ).toBe(false);
    expect(
      aCompletedChatArchive().removableAt(later(9 * DAY), leftItsConversation),
    ).toBe(true);
  });

  describe('while an older archive of the same work is stored', () => {
    const newest: ArchiveFacts = { ...finished, olderStored: true };

    it('is stored past the week after its task finished, so a task opened again never goes back to the older files', () => {
      expect(aCompletedArchive().removableAt(later(365 * DAY), newest)).toBe(
        false,
      );
    });

    it('is removed once the older one is gone and the week is over', () => {
      const alone = { ...newest, olderStored: false };

      expect(aCompletedArchive().removableAt(later(9 * DAY - 1), alone)).toBe(
        false,
      );
      expect(aCompletedArchive().removableAt(later(9 * DAY), alone)).toBe(true);
    });

    it('is still removed an hour after an even newer one is completed', () => {
      const facts = { ...newest, supersededAt: later(20 * DAY) };

      expect(
        aCompletedArchive().removableAt(later(20 * DAY + HOUR), facts),
      ).toBe(true);
    });

    it('is removed at once when its task is gone', () => {
      expect(
        aCompletedArchive().removableAt(later(1), { ...newest, holder: null }),
      ).toBe(true);
    });

    it('is removed a day after it was granted, if it was never completed', () => {
      expect(anArchive().removableAt(later(DAY), newest)).toBe(true);
    });
  });

  describe('once a task run started from it', () => {
    const startedFrom = (
      at: Date,
      facts: ArchiveFacts = owned,
    ): ArchiveFacts => ({
      ...facts,
      lastStartedFromAt: at,
    });

    it('is stored for thirty days after the latest such run started, though a newer one is completed', () => {
      const facts = startedFrom(later(2 * DAY), {
        ...owned,
        supersededAt: later(DAY),
      });

      expect(aCompletedArchive().removableAt(later(32 * DAY - 1), facts)).toBe(
        false,
      );
      expect(aCompletedArchive().removableAt(later(32 * DAY), facts)).toBe(
        true,
      );
    });

    it('is stored for thirty days though its task finished long before', () => {
      const facts = startedFrom(later(DAY), finished);

      expect(aCompletedArchive().removableAt(later(31 * DAY - 1), facts)).toBe(
        false,
      );
      expect(aCompletedArchive().removableAt(later(31 * DAY), facts)).toBe(
        true,
      );
    });

    it('is still stored while its task carries on, after the thirty days', () => {
      expect(
        aCompletedArchive().removableAt(
          later(365 * DAY),
          startedFrom(later(DAY)),
        ),
      ).toBe(false);
    });

    it('is removed at once when its task is gone', () => {
      expect(
        aCompletedArchive().removableAt(
          later(DAY + 1),
          startedFrom(later(DAY), {
            holder: null,
            supersededAt: null,
            olderStored: false,
            lastStartedFromAt: null,
            pinned: false,
          }),
        ),
      ).toBe(true);
    });
  });

  describe('while a replay set pins it', () => {
    const pinned = (facts: ArchiveFacts): ArchiveFacts => ({
      ...facts,
      lastStartedFromAt: later(DAY),
      pinned: true,
    });

    it('is stored long after the thirty days, though a newer one is completed and its task finished', () => {
      expect(
        aCompletedArchive().removableAt(
          later(365 * DAY),
          pinned({ ...finished, supersededAt: later(DAY) }),
        ),
      ).toBe(false);
    });

    it('is removed at once when its task is gone', () => {
      expect(
        aCompletedArchive().removableAt(
          later(DAY + 1),
          pinned({
            holder: null,
            supersededAt: null,
            olderStored: false,
            lastStartedFromAt: null,
            pinned: false,
          }),
        ),
      ).toBe(true);
    });

    it('is stored only the thirty days once the set lets it go', () => {
      const released = { ...pinned(finished), pinned: false };

      expect(
        aCompletedArchive().removableAt(later(31 * DAY - 1), released),
      ).toBe(false);
      expect(aCompletedArchive().removableAt(later(31 * DAY), released)).toBe(
        true,
      );
    });
  });

  it('vouches for itself as restored, with its workspace and key, once completed', () => {
    const restored = aCompletedArchive().restored;

    expect(restored.id.value).toBe('archive_1');
    expect(restored.workspaceId.value).toBe('ws_1');
    expect(restored.workingCopyKey.value).toBe('requester/subject-task_1');
  });

  it('does not vouch for a restore before it was completed', () => {
    expect(() => anArchive().restored).toThrow(InvalidStartingPointError);
  });

  it('is discarded when removed once no later run will restore it', () => {
    const gone: ArchiveFacts = {
      holder: null,
      supersededAt: null,
      olderStored: false,
      lastStartedFromAt: null,
      pinned: false,
    };

    expect(aCompletedArchive().remove(later(1), gone).isDiscarded).toBe(true);
  });

  it('stays removed when removed or completed again', () => {
    const gone: ArchiveFacts = {
      holder: null,
      supersededAt: null,
      olderStored: false,
      lastStartedFromAt: null,
      pinned: false,
    };
    const removed = aCompletedArchive().remove(later(1), gone);

    expect(removed.complete(null, later(2))).toBe(removed);
    expect(removed.remove(later(2), gone).isDiscarded).toBe(true);

    const removedUnfinished = anArchive().remove(later(DAY), owned);
    const completedLate = removedUnfinished.complete(
      storedAs(1_024),
      later(DAY + 1),
    );

    expect(completedLate.isDiscarded).toBe(true);
    expect(completedLate.completedAt).toEqual(later(DAY + 1));
  });

  it('cannot be removed while a later run may still restore it', () => {
    expect(() => aCompletedArchive().remove(later(365 * DAY), owned)).toThrow(
      InvalidWorkingCopyArchiveTransitionError,
    );
    expect(() => anArchive().remove(later(DAY - 1), owned)).toThrow(
      InvalidWorkingCopyArchiveTransitionError,
    );
  });

  it('names the cutoffs before which the removal rules remove an archive', () => {
    const cutoffs = WorkingCopyArchive.removalCutoffs(later(8 * DAY));

    expect(cutoffs).toEqual({
      grantedIncompleteBy: later(7 * DAY),
      supersededBy: later(8 * DAY - HOUR),
      releasedBy: later(DAY),
      startedFromBy: later(8 * DAY - 30 * DAY),
    });
    expect(anArchive().removableAt(later(DAY), owned)).toBe(true);
    expect(
      aCompletedArchive().removableAt(later(8 * DAY), {
        holder: { released: true, changedAt: later(DAY) },
        supersededAt: null,
        olderStored: false,
        lastStartedFromAt: null,
        pinned: false,
      }),
    ).toBe(true);
    expect(
      aCompletedArchive().removableAt(later(8 * DAY), {
        holder: carryingOn,
        supersededAt: later(8 * DAY - HOUR),
        olderStored: false,
        lastStartedFromAt: null,
        pinned: false,
      }),
    ).toBe(true);
  });

  it('carries the SHA-256 it was granted for', () => {
    expect(anArchive().location).toMatchObject({
      kind: 'spotlight',
      digest: { sha256: SHA256 },
    });
  });
});

describe('WorkingCopyArchive as a snapshot', () => {
  const inStore = () =>
    WorkingCopyArchive.grant({
      id: WorkingCopyArchiveId.of('archive_9'),
      workspaceId: WorkspaceId.of('ws_1'),
      workingCopyKey: WorkingCopyKey.of('requester', 'subject-task_1'),
      held: true,
      grantee: ArchiveGrantee.run(RunId.of('run_1')),
      location: StoreSnapshot.of(WorkingCopyStoreName.of('s3://team-a')),
      at: later(0),
    });
  const removable = {
    holder: null,
    supersededAt: null,
    olderStored: false,
    lastStartedFromAt: null,
    pinned: false,
  };

  it('is the snapshot named after it, which the host makes', () => {
    expect(inStore().snapshot?.value).toBe('spotlight-archive_9');
    expect(anArchive().snapshot).toBeNull();
  });

  it('is complete once the host says so, with nothing in Spotlight’s storage to check', () => {
    const completed = inStore().complete(null, later(1_000));

    expect(completed.isCompleted).toBe(true);
    expect(completed.restored.id.value).toBe('archive_9');
  });

  it('leaves its snapshot to a host of its store once it is removed', () => {
    const completed = inStore().complete(null, later(1_000));
    const removed = completed.remove(later(DAY), removable);

    expect(completed.snapshotRemoval).toBeNull();
    expect(removed.snapshotRemoval).toMatchObject({
      archiveId: WorkingCopyArchiveId.of('archive_9'),
      queuedAt: later(DAY),
    });
    expect(removed.snapshotRemoval?.store.value).toBe('s3://team-a');
    expect(removed.snapshotRemoval?.snapshot.value).toBe('spotlight-archive_9');
  });

  it('leaves no snapshot behind when a tar is removed, which Spotlight’s storage deletes', () => {
    expect(
      aCompletedArchive().remove(later(DAY), removable).snapshotRemoval,
    ).toBeNull();
  });

  it('keeps the size and SHA-256 of a tar apart from a snapshot', () => {
    expect(
      SpotlightStorage.of(ArchiveSize.of(1), ArchiveDigest.of(SHA256)).kind,
    ).toBe('spotlight');
  });
});
