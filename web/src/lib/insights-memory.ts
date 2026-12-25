import type {
  CutMemoryResponseDto,
  ForgottenMemoryResponseDto,
  InsightsMemoryResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { formatCount } from '@/lib/insights';
import type { MemoryDetailHeading } from '@/lib/memory';
import { FIGURE, type NestedHeading } from '@/lib/nested-table';

export type InsightsMemory = InsightsMemoryResponseDto;
export type ForgottenMemory = ForgottenMemoryResponseDto;
export type CutMemory = CutMemoryResponseDto;

export type MemoryTile = {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly detail: string;
};

export const STANDING_DETAIL = t(
  'insights.insightsMemory.inTheTeamsMemorySets',
);

export const memoryTiles = (memory: InsightsMemory): MemoryTile[] => [
  {
    id: 'standing',
    label: t('insights.insightsMemory.standingMemories'),
    value: formatCount(memory.standingCount),
    detail: STANDING_DETAIL,
  },
  {
    id: 'briefed',
    label: t('insights.insightsMemory.briefed'),
    value: formatCount(memory.memoriesBriefed),
    detail: t('insights.insightsMemory.inTheBriefsOfRuns', {
      count: memory.runsBriefed,
      runs: formatCount(memory.runsBriefed),
    }),
  },
  {
    id: 'read',
    label: t('insights.insightsMemory.read'),
    value: formatCount(memory.memoriesRead),
    detail: t('insights.insightsMemory.fromTheMemoryFolderInRuns', {
      count: memory.runsRead,
      runs: formatCount(memory.runsRead),
    }),
  },
  {
    id: 'recalled',
    label: t('insights.insightsMemory.recalled'),
    value: formatCount(memory.memoriesRecalled),
    detail: t('insights.insightsMemory.withSpotlightRecallInRuns', {
      count: memory.runsRecalled,
      runs: formatCount(memory.runsRecalled),
    }),
  },
  {
    id: 'delivered',
    label: t('insights.insightsMemory.delivered'),
    value: formatCount(memory.memoriesDelivered),
    detail: t('insights.insightsMemory.atAPathTheyAreAboutInRuns', {
      count: memory.runsDelivered,
      runs: formatCount(memory.runsDelivered),
    }),
  },
];

export const usedNoMemory = (memory: InsightsMemory): boolean =>
  memory.standingCount === 0 &&
  memory.memoriesBriefed === 0 &&
  memory.memoriesRead === 0 &&
  memory.memoriesRecalled === 0 &&
  memory.memoriesDelivered === 0 &&
  memory.forgotten.length === 0;

export const FORGOTTEN_NOTE = t(
  'insights.insightsMemory.memoriesThatAMergedPull',
);

export const cutNote = (memory: InsightsMemory): string =>
  t('insights.insightsMemory.memoriesTheCapLeftOut', {
    count: memory.runsCutThenRead,
    runs: formatCount(memory.runsCutThenRead),
  });

export const CUT_DETAILS: readonly MemoryDetailHeading[] = [
  { label: t('insights.insightsMemory.runs'), numeric: true },
];

export const MEMORY_COMPARISON_TITLE = t(
  'insights.insightsMemory.runsThatUsedMemoriesAnd',
);

export const MEMORY_COMPARISON_NOTE = t(
  'insights.insightsMemory.runsThatGotAMemory',
);

export const FORGOTTEN_DETAILS: readonly MemoryDetailHeading[] = [
  { label: t('insights.insightsMemory.reason') },
  { label: t('insights.insightsMemory.forgotten') },
];

export const MEMORY_COMPARISON_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('insights.insightsMemory.measure'),
    indent: 'edge',
    size: 'minmax(12rem,1fr)',
  },
  { label: t('insights.insightsMemory.without'), numeric: true, size: FIGURE },
  { label: t('insights.insightsMemory.with'), numeric: true, size: FIGURE },
  {
    label: t('insights.insightsMemory.change'),
    numeric: true,
    size: 'minmax(7rem,max-content)',
  },
];
