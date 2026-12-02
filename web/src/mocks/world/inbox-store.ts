import type {
  CodeReviewResponseDto,
  MemoryReviewResponseDto,
  StationAlertFiringResponseDto,
  TaskDecisionsResponseDto,
} from '@/lib/api';
import { perWorld } from '@/mocks/world';
import { freshInbox, type InboxEntry, seedInbox } from '@/mocks/world/inbox';
import { seedAlerts } from '@/mocks/world/inbox-alerts';
import { seedMemoryReviews } from '@/mocks/world/inbox-memories';
import { seedCodeReviews, seedDecisions } from '@/mocks/world/inbox-reviews';

export type InboxStore = {
  entries: InboxEntry[];
  alerts: Record<string, StationAlertFiringResponseDto>;
  codeReviews: Record<string, CodeReviewResponseDto>;
  decisions: Record<string, TaskDecisionsResponseDto>;
  memoryReviews: Record<string, MemoryReviewResponseDto>;
  reopenedChats: string[];
  made: number;
};

const EMPTY: InboxStore = {
  entries: [],
  alerts: {},
  codeReviews: {},
  decisions: {},
  memoryReviews: {},
  reopenedChats: [],
  made: 0,
};

export const inboxStore = perWorld((kind): InboxStore =>
  kind === 'empty'
    ? { ...structuredClone(EMPTY), entries: freshInbox() }
    : {
        entries: seedInbox(),
        alerts: seedAlerts(),
        codeReviews: seedCodeReviews(),
        decisions: seedDecisions(),
        memoryReviews: seedMemoryReviews(),
        reopenedChats: [],
        made: 0,
      },
);

export const nextId = (prefix: string): string => {
  const store = inboxStore();
  store.made += 1;

  return `${prefix}_${store.made}`;
};
