// Spotlight clears up stored files a page of 50 at a time, for 20 seconds, and goes on from there in the next pass.
//
//   101 archives of deleted tasks, and a page takes 10 seconds    // → all gone after one pass
//   101 archives of deleted tasks, and a page takes 30 seconds    // → 50 gone, then 100, then all
import type {
  ArchiveCursor,
  ArchiveDue,
} from '@runs/application/ports/archive-references.port';
import { RemoveReleasedArchives } from '@runs/application/services/remove-released-archives.service';
import {
  holding,
  InMemoryArchives,
  InMemoryArchiveStore,
} from '@runs/application/services/working-copy-archives.fake-spec';
import {
  aCompletedArchive,
  GRANTED_AT,
} from '@runs/domain/aggregates/working-copy-archive.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const PAGE = 50;
const PASS_SECONDS = 20;
const PASSES = 5;

interface History {
  readonly archives: number;
  readonly secondsAPage: number;
  // The one that cannot be read, in every pass.
  readonly broken: number | null;
}

const histories = [0, 1, 49, 50, 51, 99, 100, 101, 130].flatMap((archives) =>
  [0, 6, 10, 19, 20, 30].flatMap((secondsAPage) =>
    [null, 0, 49, 50, 100]
      .filter((broken) => broken === null || broken < archives)
      .map((broken): History => ({ archives, secondsAPage, broken })),
  ),
);

const idOf = (index: number): string =>
  `archive_${String(index).padStart(3, '0')}`;

const pagesAPass = (secondsAPage: number): number =>
  secondsAPage === 0 ? Infinity : Math.ceil(PASS_SECONDS / secondsAPage);

oracleProperty({
  id: 'runs-archive-removal-passes',
  law: {
    statement:
      'However many archives are due, each is removed once, and one that cannot be removed holds up no other. A pass begins no page once 20 seconds are over, and the next pass begins where it ended, so the first ones cannot keep the last ones waiting.',
    authority:
      "remove-released-archives.service.ts: 'A pass goes on page after page for this long, well inside the job's minute, and the next pass goes on from there.'",
    limits:
      'All archives are of deleted tasks, so all are due. Two servers that clear up at once are left out.',
  },
  owns: [
    'src/contexts/runs/application/services/remove-released-archives.service.ts#RemoveReleasedArchives.processDue',
  ],
  histories,
  label: ({ archives, secondsAPage, broken }) =>
    `${archives} archives, ${secondsAPage} s a page${broken === null ? '' : `, number ${broken} cannot be read`}`,
  model: ({ archives, secondsAPage, broken }) => {
    let left = Array.from({ length: archives }, (_, index) => index);
    // The place of the last one that was read; the end begins again at the start.
    let read = -1;

    return Array.from({ length: PASSES }, () => {
      for (let page = 0; page < pagesAPass(secondsAPage); page += 1) {
        const due = left.filter((each) => each > read).slice(0, PAGE);

        left = left.filter((each) => each === broken || !due.includes(each));
        read = due.length === PAGE ? Math.max(...due) : -1;

        if (read === -1) {
          break;
        }
      }

      return { left: left.length, deleted: archives - left.length };
    });
  },
  driver: noting(
    async ({ archives: count, secondsAPage, broken }: History, observe) => {
      let now = GRANTED_AT.getTime() + 60_000;
      const archives = new InMemoryArchives();
      const store = new InMemoryArchiveStore();

      for (let index = 0; index < count; index += 1) {
        await archives.add(aCompletedArchive({ id: idOf(index) }));
      }

      const reads = partial<InMemoryArchives>({
        find: async (id) => {
          if (broken !== null && id.value === idOf(broken)) {
            throw new Error('the row cannot be read');
          }

          return archives.find(id);
        },
        save: async (archive) => archives.save(archive),
      });
      const dueOf = (id: string): ArchiveDue | null => {
        const archive = archives.stored.get(id);

        return archive
          ? {
              id: archive.id,
              workingCopyKey: archive.workingCopyKey,
              grantedAt: archive.grantedAt,
              supersededAt: null,
              olderStored: false,
              lastStartedFromAt: null,
              pinned: false,
            }
          : null;
      };
      const removal = new RemoveReleasedArchives(
        {
          due: async (_cutoffs, after: ArchiveCursor | null, limit) => {
            now += secondsAPage * 1_000;

            const due = [...archives.stored.keys()]
              .filter((id) => after === null || id > after.id.value)
              .slice(0, limit)
              .flatMap((id) => dueOf(id) ?? []);
            const last = itemAt(due, due.length - 1);

            return {
              due,
              next:
                due.length === limit && last
                  ? { grantedAt: last.grantedAt, id: last.id }
                  : null,
            };
          },
          of: async ({ value }) => dueOf(value),
        },
        {
          referencing: async (_workspace, work) => work(),
          removing: async (_workspace, work) => work(),
        },
        // Work holds none of them any more.
        holding('requester'),
        reads,
        store,
        {
          queue: async () => {},
          due: async () => [],
          forget: async () => true,
        },
        { now: () => new Date(now), sleep: async () => {} },
        partial<LoggerPort>({ error: () => {} }),
      );
      const passes: { left: number; deleted: number }[] = [];

      for (let pass = 0; pass < PASSES; pass += 1) {
        await removal.processDue();
        passes.push({
          left: archives.stored.size,
          deleted: store.removed.length,
        });
      }

      observe('passes', passes);
    },
  ),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'passes',
      'all go, page after page',
      seen(observations, 'passes'),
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
      law: 'all go, page after page',
      history: { enumerated: 0 },
      corrupt: saying('passes', null),
    },
  ],
});
