import type {
  TaskResponseDto,
  TaskRunResponseDto,
  TeamRunResponseDto,
} from '@/lib/api';
import { formatHarness, type NamedHarness } from '@/lib/harness-name';
import { t } from '@/lib/i18n';
import { counted, type RunJournal } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { type RunWaiting, type WaitingWork, workName } from '@/lib/run-waiting';

export type Run = TaskRunResponseDto;

export type TeamRun = TeamRunResponseDto;

export type Review = NonNullable<Run['review']>;

export type YourMessage = Run['yourMessage'];

const REFUSED: Partial<Record<YourMessage, string>> = {
  'awaits-another': t('runs.run.messageRefusal.awaitsAnother'),
  'awaits-decision': t('runs.run.messageRefusal.awaitsDecision'),
  'not-acting': t('runs.run.messageRefusal.notActing'),
  'moved-on': t('runs.run.messageRefusal.movedOn'),
  'not-on-team': t('runs.run.messageRefusal.notOnTeam'),
};

export const messageRefusal = (yours: YourMessage): string | null =>
  REFUSED[yours] ?? null;

/** Whose reply a task waits for, when that is not the person who reads it. */
export const waitingForReply = (assignee: string | undefined): string =>
  nonEmpty(assignee)
    ? t('runs.run.waitingForPerson', { person: assignee })
    : t('runs.run.waitingForTeam');

/** The same, for somebody who can ask an agent meanwhile. */
export const waitingToAsk = (assignee: string | undefined): string =>
  nonEmpty(assignee)
    ? t('runs.waitingComposer.askWhilePerson', { person: assignee })
    : t('runs.waitingComposer.askWhileTeam');

export const WRITE_A_MESSAGE = t('runs.run.messagePlaceholder');

export const LINE_SETS_REPOSITORIES = t('runs.run.repositoriesSetByLine');

export const formatTokens = (count: number | null): string =>
  count === null ? t('runs.run.notReported') : counted(count);

export type Progress = NonNullable<TaskResponseDto['progress']>;

export type ShownProgress = Progress | 'finishing';

export const shownProgress = (
  progress: Progress | null,
  runId: string | null,
  journals: readonly {
    readonly runId: string;
    readonly marks: Pick<RunJournal['marks'], 'agentStoppedAt'>;
  }[],
): ShownProgress | null =>
  progress === 'stopping' &&
  journals.some(
    (each) => each.runId === runId && each.marks.agentStoppedAt !== null,
  )
    ? 'finishing'
    : progress;

export const underway = (run: Pick<Run, 'progress'>): boolean =>
  run.progress !== null;

export const newestRunAt = (
  runs: readonly Run[],
  stationId: string,
): Run | null =>
  runs
    .filter((run) => run.station?.id === stationId)
    .reduce<Run | null>(
      (newest, run) =>
        newest && newest.startedAt >= run.startedAt ? newest : run,
      null,
    );

export const stoppable = (
  run: Pick<Run, 'progress' | 'stoppableByYou'>,
): boolean => run.stoppableByYou && run.progress === 'in-progress';

export const idleNoteOf = (run: Pick<Run, 'state'>): string =>
  run.state === 'failed'
    ? t('runs.run.failedBeforeStart')
    : t('runs.run.endedBeforeStart');

export const waitsOnPerson = (run: Pick<Run, 'state' | 'progress'>): boolean =>
  run.state === 'suspended' && run.progress === null;

export const runStatus = (run: Run): string | null => {
  if (run.waitingForYou) {
    return t('runs.run.waitingForYou');
  }
  if (run.state === 'cancelled') {
    return t('runs.run.cancelled');
  }
  if (run.state === 'superseded') {
    return t('runs.run.superseded');
  }

  return null;
};

// A run that waits for offline hosts, a usage limit or a rejected credential says so where it shows it is queued, so it needs no second line.
type SaidWhereQueued = 'hosts-offline' | 'usage-limit' | 'rejected-credential';

type WaitReason = Exclude<
  NonNullable<Run['waiting']>['reason'],
  SaidWhereQueued
>;

const WAIT_REASONS: Readonly<
  Record<
    Exclude<WaitReason, 'image-unavailable' | 'harness-unavailable'>,
    (work: WaitingWork) => string
  >
> = {
  'hosts-pull': (work) =>
    t('runs.run.waitReason.hostsPull', { what: workName(work) }),
  'no-pool-has-room': (work) =>
    t('runs.run.waitReason.noPoolHasRoom', { what: workName(work) }),
  'platform-pool-not-allowed': (work) =>
    t('runs.run.waitReason.platformPoolNotAllowed', { what: workName(work) }),
  'platform-pool-disabled': (work) =>
    t('runs.run.waitReason.platformPoolDisabled', { what: workName(work) }),
  'no-pool-keeps-its-working-copies': (work) =>
    t('runs.run.waitReason.noPoolKeepsCopies', { what: workName(work) }),
  // A judging run names no label and no image, so this reason means that no pool or host is connected.
  'no-pool-matches': (work) =>
    work === 'judging run'
      ? t('runs.run.waitReason.noPoolForJudging')
      : t('runs.run.waitReason.noPoolMatches', { what: workName(work) }),
  'no-default-image': (work) =>
    t('runs.run.waitReason.noDefaultImage', { what: workName(work) }),
};

// No online host can start the run's image, as when it can't be pulled; Runners shows each host's reason (R11-P2-54).
const imageWords = (image: string | null, work: WaitingWork): string =>
  image === null
    ? WAIT_REASONS['hosts-pull'](work)
    : t('runs.run.waitReason.imageUnavailable', {
        what: workName(work),
        image: formatImage(image),
      });

// The words for a reason that this version of the app does not know, as from a newer control plane, are none.
const hasWords = (reason: string): reason is keyof typeof WAIT_REASONS =>
  Object.hasOwn(WAIT_REASONS, reason);

// Queued work keeps the agent it was queued with. Only a run at a station can start over, with the agent that the station has then.
const harnessWords = (agent: string, work: WaitingWork): string =>
  work === 'run'
    ? t('runs.run.waitReason.harnessUnavailableForRun', { agent })
    : t('runs.run.waitReason.harnessUnavailable', {
        agent,
        what: workName(work),
      });

// Why queued work waits, in words that name the work; null for a reason that its own line says, such as offline hosts.
export const waitWordsOf = (
  { reason, image, harness }: Pick<RunWaiting, 'reason' | 'image' | 'harness'>,
  what: WaitingWork,
  harnesses?: readonly NamedHarness[],
): string | null => {
  if (reason === 'image-unavailable') {
    return imageWords(image, what);
  }

  if (reason === 'harness-unavailable') {
    return harnessWords(
      harness === null
        ? t('runs.run.unnamedAgent')
        : formatHarness(harnesses, harness),
      what,
    );
  }

  return hasWords(reason) ? WAIT_REASONS[reason](what) : null;
};

// The reasons that `waitsItsTurn` in the control plane counts as waiting for a turn; the API does not say it for a run or a chat.
const TURNS: readonly string[] = [
  'hosts-pull',
  'no-pool-has-room',
] satisfies readonly WaitReason[];

// Why queued work cannot start until something changes; null while it only waits its turn.
export const stuckWordsOf = (
  waiting: RunWaiting | null | undefined,
  what: WaitingWork,
  harnesses?: readonly NamedHarness[],
): string | null =>
  !waiting || TURNS.includes(waiting.reason)
    ? null
    : waitWordsOf(waiting, what, harnesses);

export const waitReason = (
  run: Pick<Run, 'state' | 'waiting'>,
  harnesses?: readonly NamedHarness[],
): string | null => {
  return run.state === 'queued' && run.waiting
    ? waitWordsOf(run.waiting, 'run', harnesses)
    : null;
};

export const formatImage = (image: string): string =>
  image.replace(/@sha256:([0-9a-f]{12})[0-9a-f]{52}$/, '@sha256:$1');

export const runPath = (slug: string, teamId: string, runId: string): string =>
  `/w/${slug}/team/${teamId}/runs/${encodeURIComponent(runId)}`;

const DAY = 24 * 60 * 60 * 1000;

const midnight = (at: Date): number =>
  new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();

export const aged = (at: string): string => {
  const days = Math.round(
    (midnight(new Date()) - midnight(new Date(at))) / DAY,
  );

  if (days <= 0) {
    return t('runs.run.today');
  }
  if (days === 1) {
    return t('runs.run.yesterday');
  }
  if (days < 14) {
    return t('runs.run.daysAgo', { count: days });
  }
  if (days < 56) {
    return t('runs.run.weeksAgo', { count: Math.floor(days / 7) });
  }

  const months = Math.floor(days / 30);
  return months <= 1
    ? t('runs.run.oneMonthAgo')
    : t('runs.run.monthsAgo', { count: months });
};

export const byAge = <T extends { startedAt: string }>(
  runs: readonly T[],
): [string, T[]][] => {
  const grouped: [string, T[]][] = [];

  for (const run of runs) {
    const label = aged(run.startedAt);
    const last = grouped.at(-1);

    if (last !== undefined && last[0] === label) {
      last[1].push(run);
    } else {
      grouped.push([label, [run]]);
    }
  }

  return grouped;
};

export const RUN_FILTERS = [
  { id: 'all', label: t('runs.run.all') },
  { id: 'waiting-for-you', label: t('runs.run.waitingForYou') },
] as const;

export type RunFilter = (typeof RUN_FILTERS)[number]['id'];

export const ALL_RUNS: RunFilter = 'all';

export const RUN_FILTER_PARAM = 'filter';

export const asRunFilter = (raw: string): RunFilter =>
  RUN_FILTERS.find((filter) => filter.id === raw)?.id ?? ALL_RUNS;

export const inRunFilter = (
  filter: RunFilter,
  run: Pick<TeamRun, 'waitingForYou'>,
): boolean => filter === 'all' || run.waitingForYou;
