// A runner asks where to keep the working copy of its run: as a tar that it uploads, or as a snapshot in a store that its host reaches.
//
//   opened in store zfs from base b1; a snapshot of b1   // → kept in zfs
//   opened in store zfs from base b1; a tar              // → refused
//   opened in store zfs from b1, restored one of b2; a snapshot of b2  // → kept in zfs
import { InvalidWorkingCopyArchiveError } from '@runs/domain/exceptions/invalid-working-copy-archive.error';
import { ArchiveDigest } from '@runs/domain/value-objects/archive-digest.vo';
import {
  type ArchiveLocation,
  archiveLocationOf,
  SpotlightStorage,
  StoreSnapshot,
} from '@runs/domain/value-objects/archive-location.vo';
import { ArchiveSize } from '@runs/domain/value-objects/archive-size.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const BASES = [null, 'b1', 'b2', 'b3'] as const;

type Base = (typeof BASES)[number];

interface InStore {
  readonly store: 'zfs' | 'btrfs';
  readonly base: Base;
}

interface History {
  readonly asked: 'a tar' | { readonly base: Base };
  // Where Spotlight told the host to open the working copy. Null for none.
  readonly opened: InStore | null;
  readonly restored: InStore | 'a tar' | null;
}

const IN_STORES: readonly InStore[] = (['zfs', 'btrfs'] as const).flatMap(
  (store) => BASES.map((base) => ({ store, base })),
);

const histories: readonly History[] = [
  'a tar' as const,
  ...BASES.map((base) => ({ base })),
].flatMap((asked) =>
  [null, ...IN_STORES].flatMap((opened) =>
    [null, 'a tar' as const, ...IN_STORES].map((restored) => ({
      asked,
      opened,
      restored,
    })),
  ),
);

const said = (each: InStore | 'a tar' | null): string =>
  each === null
    ? 'nowhere'
    : each === 'a tar'
      ? each
      : `${each.store} from ${each.base ?? 'no base'}`;

const owed = ({ asked, opened, restored }: History): string => {
  if (asked === 'a tar') {
    return opened ? 'refused' : 'a tar';
  }
  if (!opened) {
    return 'refused';
  }
  const bases = [
    opened.base,
    ...(restored !== null &&
    restored !== 'a tar' &&
    restored.store === opened.store
      ? [restored.base]
      : []),
  ];

  return bases.includes(asked.base)
    ? said({ store: opened.store, base: asked.base })
    : 'refused';
};

const nameOf = (base: Base): SnapshotName | null =>
  base === null ? null : SnapshotName.of(base);

const TAR = SpotlightStorage.of(
  ArchiveSize.of(1024),
  ArchiveDigest.of('a'.repeat(64)),
);

const locationOf = (restored: History['restored']): ArchiveLocation | null => {
  if (restored === null) {
    return null;
  }

  return restored === 'a tar'
    ? TAR
    : StoreSnapshot.of(
        WorkingCopyStoreName.of(restored.store),
        nameOf(restored.base),
      );
};

oracleProperty({
  id: 'runs-archive-locations',
  law: {
    statement:
      'Where a working copy is kept follows from where Spotlight had it opened, whatever the runner says: in the same store if it was opened in one, and otherwise as a tar with Spotlight. A snapshot descends from the base that the working copy was opened from, or from that of the one the run restored in that store; any other is refused.',
    authority:
      "archive-location.vo.ts: 'Where an archive is kept follows from where Spotlight told the host to open the working copy, never from what the runner names.' and 'The base of a snapshot is the base the working copy was opened from, or the base of the working copy the run restored: nothing else.'",
    limits:
      'The rule alone. Which store and base a host is told, and that a runner archives only its own run, are not here. When an archive is removed is in runs-archive-removal.',
  },
  owns: [
    'src/contexts/runs/domain/value-objects/archive-location.vo.ts#archiveLocationOf',
    'src/contexts/runs/domain/value-objects/archive-location.vo.ts#StoreSnapshot',
  ],
  histories,
  label: ({ asked, opened, restored }) =>
    `opened in ${said(opened)}, restored from ${said(restored)}; ${asked === 'a tar' ? asked : `a snapshot of ${asked.base ?? 'no base'}`}`,
  model: owed,
  driver: noting(({ asked, opened, restored }: History, observe) => {
    try {
      const location = archiveLocationOf(
        asked === 'a tar'
          ? { kind: 'tar', size: 1024, sha256: 'a'.repeat(64) }
          : { kind: 'snapshot', base: asked.base },
        opened && {
          store: WorkingCopyStoreName.of(opened.store),
          base: nameOf(opened.base),
        },
        locationOf(restored),
      );

      observe(
        'outcome',
        location.kind === 'spotlight'
          ? 'a tar'
          : `${location.store.value} from ${location.base?.value ?? 'no base'}`,
      );
    } catch (error) {
      if (!(error instanceof InvalidWorkingCopyArchiveError)) {
        throw error;
      }
      observe('outcome', 'refused');
    }
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'kept where it was opened',
      seen(observations, 'outcome'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is said',
      law: 'kept where it was opened',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
