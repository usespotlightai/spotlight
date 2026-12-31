import { describe, expect, it } from 'vitest';

import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import {
  alikeOf,
  acceptedMemory,
  copyable,
  dismissable,
  draftFailureOf,
  draftFailureText,
  filterOf,
  type Memory,
  type MemorySet,
  memoryCounts,
  memoryFileUrl,
  memoryPath,
  narrowed,
  newMemoryUrl,
  type ProposedMemory,
  paramsOf,
  placeTreeOf,
  leftAsItIsText,
  proposalStateOf,
  proposalStatusOf,
  proposalTitleOf,
  proposedSummary,
  rejectedMemory,
  scopeOf,
  setForScope,
  suppliedMemories,
  undecided,
  writableSource,
  writing,
} from '@/lib/memory';
import { partial } from '@/test/partial';

const memory = (over: Partial<ProposedMemory> = {}): ProposedMemory => ({
  id: 'memory_1',
  body: 'Name branches after the ticket.',
  state: 'proposed',
  scope: 'team',
  repository: null,
  paths: [],
  forgets: null,
  draft: {
    key: 'branch-names',
    folder: null,
    file: null,
    text: 'Name branches after the ticket.\n',
    hcl: '',
    writable: true,
  },
  pullRequest: null,
  acceptedBy: null,
  closedBy: null,
  settledAt: null,
  ending: null,
  harness: null,
  steps: [],
  notes: [],
  restsOn: 'run',
  replaces: null,
  alike: [],
  ...over,
});

const ADA = { id: 'user_1', name: 'Ada', image: null };

const FORGETTING = {
  key: 'delivery/retries',
  reason: 'The code no longer does this.',
};

const set = (over: Partial<MemorySet> = {}): MemorySet => ({
  setId: 'set_team',
  line: null,
  station: null,
  source: { repository: 'acme/handbook', path: 'memory/core' },
  writable: true,
  warnings: [],
  ...over,
});

describe('scopeOf', () => {
  it('says where a memory applies', () => {
    expect(scopeOf(memory())).toBe('the whole team');
    expect(scopeOf(memory({ scope: 'station' }))).toBe('this station');
  });
});

describe('proposedSummary', () => {
  it('counts what the agent proposed, and what still waits for a person to accept or dismiss', () => {
    expect(
      proposedSummary(
        [
          memory(),
          memory({ id: 'memory_2', state: 'accepted', acceptedBy: ADA }),
          memory({ id: 'memory_3', state: 'opened', acceptedBy: ADA }),
        ],
        'Claude Code',
      ),
    ).toBe('Claude Code proposed 3 memories, 1 to review');
    expect(proposedSummary([memory({ state: 'merged' })])).toBe(
      'The agent proposed 1 memory, all reviewed',
    );
  });
});

describe('proposalTitleOf', () => {
  it('asks while it waits, then says how it was settled', () => {
    expect(proposalTitleOf(memory())).toBe('Remember this?');
    expect(proposalTitleOf(memory({ state: 'accepted' }))).toBe('Remembering');
    expect(proposalTitleOf(memory({ state: 'opened' }))).toBe('Remembering');
    expect(proposalTitleOf(memory({ state: 'merged' }))).toBe('Remembered');
    expect(proposalTitleOf(memory({ state: 'closed' }))).toBe('Dismissed');
  });

  it('asks to forget a memory by its key, and names it once forgotten', () => {
    expect(proposalTitleOf(memory({ forgets: FORGETTING }))).toBe(
      'Forget delivery/retries?',
    );
    expect(
      proposalTitleOf(memory({ forgets: FORGETTING, state: 'accepted' })),
    ).toBe('Forgetting delivery/retries');
    expect(
      proposalTitleOf(memory({ forgets: FORGETTING, state: 'merged' })),
    ).toBe('Forgot delivery/retries');
  });

  it('says a memory was kept when the team changed it before Spotlight could forget it, not that somebody dismissed it', () => {
    const ada = { id: 'user_ada', name: 'Ada', image: null };
    const kept = memory({
      forgets: FORGETTING,
      state: 'closed',
      acceptedBy: ada,
      ending: 'changed_by_team',
    });
    const titled = (over: Partial<ProposedMemory>) =>
      proposalTitleOf({ ...kept, ...over });

    expect(proposalTitleOf(kept)).toBe('Kept delivery/retries');
    expect(leftAsItIsText(kept)).toBe(
      'Ada chose to forget it, but the team changed it first. Spotlight left it as it is.',
    );
    expect(
      leftAsItIsText({ ...kept, acceptedBy: { ...ada, name: null } }),
    ).toBe(
      'Chosen to forget, but the team changed it first. Spotlight left it as it is.',
    );
    expect(titled({ closedBy: ada, ending: 'dismissed' })).toBe('Dismissed');
    expect(titled({ ending: 'closed' })).toBe('Dismissed');
  });

  it('says a memory the team removed first is forgotten, though its proposal closed with no pull request', () => {
    const removed = memory({
      forgets: FORGETTING,
      state: 'closed',
      acceptedBy: { id: 'user_ada', name: 'Ada', image: null },
      ending: 'removed_by_team',
    });
    const merged = { ...removed, state: 'merged', ending: 'merged' } as const;

    expect(proposalTitleOf(removed)).toBe('Forgot delivery/retries');
    expect(proposalStatusOf(removed)).toBe('approved');
    expect(proposalStateOf(removed)).toBe(proposalStateOf(merged));
  });

  it('says dismissed at once for one that was to be forgotten, before the server answers', () => {
    const forgetting = memory({
      forgets: FORGETTING,
      state: 'accepted',
      acceptedBy: { id: 'user_ada', name: 'Ada', image: null },
    });

    expect(
      rejectedMemory({ memories: [forgetting] }, forgetting.id).memories.map(
        proposalTitleOf,
      ),
    ).toEqual(['Dismissed']);
  });

  it('waits while it is proposed, accepted or in a pull request', () => {
    expect(proposalStatusOf(memory())).toBe('pending');
    expect(proposalStatusOf(memory({ state: 'accepted' }))).toBe('pending');
    expect(proposalStatusOf(memory({ state: 'opened' }))).toBe('pending');
    expect(proposalStatusOf(memory({ state: 'merged' }))).toBe('approved');
    expect(proposalStatusOf(memory({ state: 'closed' }))).toBe('dismissed');
  });
});

describe('what a person can do with a proposal', () => {
  it('asks to accept or dismiss only while proposed', () => {
    expect(undecided(memory())).toBe(true);
    expect(undecided(memory({ state: 'accepted' }))).toBe(false);
    expect(undecided(memory({ state: 'opened' }))).toBe(false);
  });

  it('dismisses it until it is merged or closed', () => {
    expect(
      (['proposed', 'accepted', 'opened', 'merged', 'closed'] as const).map(
        (state) => dismissable(memory({ state })),
      ),
    ).toEqual([true, true, true, false, false]);
  });

  it('offers to copy only an accepted proposal Spotlight cannot write', () => {
    const unwritable = { ...memory().draft, writable: false };

    expect(copyable(memory({ draft: unwritable }))).toBe(false);
    expect(copyable(memory({ state: 'accepted', draft: unwritable }))).toBe(
      true,
    );
    expect(copyable(memory({ state: 'accepted' }))).toBe(false);
    expect(writing(memory({ state: 'accepted' }))).toBe(true);
    expect(writing(memory({ state: 'accepted', draft: unwritable }))).toBe(
      false,
    );
  });
});

describe('draftFailureOf', () => {
  const FAILURE = {
    repository: 'acme/handbook',
    reason: 'Repository was archived so is read-only',
    at: '2026-12-10T09:00:00.000Z',
  };
  const inHandbook = memory({
    draft: {
      ...memory().draft,
      folder: { repository: 'acme/handbook', path: 'memory/core' },
    },
  });

  it('finds the failure of the repository a memory is written to, and says it', () => {
    expect(draftFailureOf(inHandbook, [FAILURE])).toBe(FAILURE);
    expect(
      draftFailureOf(inHandbook, [{ ...FAILURE, repository: 'acme/api' }]),
    ).toBeNull();
    expect(draftFailureOf(memory(), [FAILURE])).toBeNull();
    expect(draftFailureText(FAILURE)).toBe(
      'Couldn’t write to acme/handbook. Reason: Repository was archived so is read-only. Spotlight retries hourly.',
    );
  });
});

describe('acceptedMemory', () => {
  it('accepts one memory, leaving the others as they are', () => {
    const review = {
      memories: [memory({ id: 'one' }), memory({ id: 'two' })],
    };

    expect(
      acceptedMemory(review, 'one').memories.map((each) => each.state),
    ).toEqual(['accepted', 'proposed']);
  });
});

describe('rejectedMemory', () => {
  it('closes one memory, leaving the others as they are', () => {
    const review = {
      memories: [memory({ id: 'one' }), memory({ id: 'two' })],
    };

    expect(
      rejectedMemory(review, 'one').memories.map((each) => each.state),
    ).toEqual(['closed', 'proposed']);
  });
});

describe('filterOf and paramsOf', () => {
  it('reads a filter from the address and writes back only what narrows it', () => {
    const filter = filterOf(
      new URLSearchParams('line=delivery&search=retries&kind=failure'),
    );

    expect(filter).toEqual({
      line: 'delivery',
      station: null,
      repository: null,
      search: 'retries',
    });
    expect(narrowed(filter)).toBe(true);
    expect(paramsOf(filter)).toEqual({ line: 'delivery', search: 'retries' });
    expect(paramsOf(filterOf(new URLSearchParams()))).toEqual({});
  });
});

describe('placeTreeOf', () => {
  const lines = [
    partial<LineResponseDto>({
      id: 'line_delivery',
      key: 'delivery',
      name: 'Delivery',
      stations: [
        partial<StationResponseDto>({
          id: 'station_build',
          key: 'implementation',
          name: 'Implementation',
        }),
      ],
    }),
  ];

  it('nests the station, repository and each path under the line, read from the key', () => {
    expect(
      placeTreeOf(
        {
          key: 'delivery/implementation/retries',
          scope: 'station',
          repository: 'acme/worker',
          paths: ['src/retries/deliver.ts', 'src/queue/'],
        },
        lines,
      ),
    ).toEqual({
      kind: 'line',
      label: 'Delivery',
      joinedBy: null,
      children: [
        {
          kind: 'station',
          label: 'Implementation',
          joinedBy: ' › ',
          children: [
            {
              kind: 'repository',
              label: 'acme/worker',
              joinedBy: ' › ',
              children: [
                {
                  kind: 'path',
                  label: 'src/retries/deliver.ts',
                  joinedBy: ' › ',
                  children: [],
                },
                {
                  kind: 'path',
                  label: 'src/queue/',
                  joinedBy: ' › ',
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it('names a line or station that is gone by its key', () => {
    const joined = (node: ReturnType<typeof placeTreeOf>): string =>
      `${node.joinedBy ?? ''}${node.label}${node.children.map(joined).join('')}`;

    expect(
      joined(
        placeTreeOf(
          {
            key: 'gone/missing/retries',
            scope: 'station',
            repository: null,
            paths: [],
          },
          lines,
        ),
      ),
    ).toBe('gone › missing');
  });

  it('roots a team-wide memory at the team', () => {
    expect(
      placeTreeOf(
        { key: 'retries', scope: 'team', repository: 'acme/api', paths: [] },
        lines,
      ),
    ).toEqual({
      kind: 'team',
      label: 'The whole team',
      joinedBy: null,
      children: [
        {
          kind: 'repository',
          label: 'acme/api',
          joinedBy: ' › ',
          children: [],
        },
      ],
    });
  });
});

describe('memory files on GitHub', () => {
  it('finds the set of the scope a filter names', () => {
    const sets = [
      set(),
      set({ setId: 'set_line', line: 'delivery' }),
      set({
        setId: 'set_station',
        line: 'delivery',
        station: 'implementation',
      }),
    ];

    expect(setForScope({ line: null, station: null }, sets)?.setId).toBe(
      'set_team',
    );
    expect(setForScope({ line: 'delivery', station: null }, sets)?.setId).toBe(
      'set_line',
    );
    expect(
      setForScope({ line: 'delivery', station: 'implementation' }, sets)?.setId,
    ).toBe('set_station');
    expect(
      setForScope({ line: null, station: 'implementation' }, sets)?.setId,
    ).toBe('set_team');
  });

  it('links only to a source folder that Spotlight can write to', () => {
    expect(writableSource(set())).toEqual({
      repository: 'acme/handbook',
      path: 'memory/core',
    });
    expect(writableSource(set({ writable: false }))).toBeNull();
    expect(writableSource(set({ source: null, writable: false }))).toBeNull();
    expect(writableSource(null)).toBeNull();
  });

  it('edits and deletes the file of a memory, and adds files, on the default branch', () => {
    const file = {
      repository: 'acme/handbook',
      path: 'memory/delivery/retry uploads.md',
    };
    const source = { repository: 'acme/handbook', path: 'memory/core/' };

    expect(memoryFileUrl({ file, writable: true }, 'edit')).toBe(
      'https://github.com/acme/handbook/edit/HEAD/memory/delivery/retry%20uploads.md',
    );
    expect(memoryFileUrl({ file, writable: true }, 'delete')).toBe(
      'https://github.com/acme/handbook/delete/HEAD/memory/delivery/retry%20uploads.md',
    );
    expect(memoryFileUrl({ file, writable: false }, 'edit')).toBeNull();
    expect(memoryFileUrl({ file: null, writable: true }, 'edit')).toBeNull();
    expect(newMemoryUrl(source)).toBe(
      'https://github.com/acme/handbook/new/HEAD/memory/core',
    );
  });
});

describe('the memories of a run', () => {
  it('supplies what was briefed, then what was recalled on top of it, once each', () => {
    const briefed = partial<Memory>({ revisionId: 'revision_b' });
    const both = partial<Memory>({ revisionId: 'revision_both' });
    const recalled = partial<Memory>({ revisionId: 'revision_r' });

    expect(
      suppliedMemories({
        briefed: [briefed, both],
        omitted: [partial<Memory>({ revisionId: 'revision_c' })],
        recalled: [both, recalled],
        proposed: [],
        reviewItemId: null,
      }),
    ).toEqual([briefed, both, recalled]);
  });

  it('counts only what there was', () => {
    expect(
      memoryCounts({
        briefed: [],
        omitted: [],
        recalled: [],
        proposed: [memory()],
        reviewItemId: null,
      }),
    ).toEqual([{ what: 'Proposed', count: 1 }]);
  });

  it('says the state of a proposal', () => {
    expect(proposalStateOf(memory())).toBe('Waiting for you');
    expect(proposalStateOf(memory({ state: 'accepted' }))).toBe('Remembering');
    expect(
      proposalStateOf(memory({ state: 'accepted', forgets: FORGETTING })),
    ).toBe('Forgetting');
    expect(proposalStateOf(memory({ state: 'opened' }))).toBe(
      'Pull request open',
    );
    expect(proposalStateOf(memory({ state: 'merged' }))).toBe('Merged');
    expect(proposalStateOf(memory({ state: 'closed' }))).toBe('Dismissed');
  });

  it('links to one memory on the team’s memory page by its key', () => {
    expect(memoryPath('acme', 'team_1', 'delivery/retries')).toBe(
      '/w/acme/team/team_1/memory?memory=delivery%2Fretries',
    );
  });
});

describe('alikeOf', () => {
  it('finds nothing alike where an older server does not say', () => {
    expect(alikeOf({})).toEqual([]);
  });
});
