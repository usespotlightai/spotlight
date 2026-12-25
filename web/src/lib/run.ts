import type {
  TaskResponseDto,
  TaskRunResponseDto,
  TeamRunResponseDto,
} from '@/lib/api';
import { formatHarness, type NamedHarness } from '@/lib/harness-name';
import { counted, type RunJournal } from '@/lib/inbox';
import type { RunWaiting, WaitingWork } from '@/lib/run-waiting';

export type Run = TaskRunResponseDto;

export type TeamRun = TeamRunResponseDto;

export type Review = NonNullable<Run['review']>;

export type YourMessage = Run['yourMessage'];

const REFUSED: Partial<Record<YourMessage, string>> = {
  'awaits-another': 'It waits for another person to answer.',
  'awaits-decision':
    'Its run waits for a decision on an approval, which a message cannot give. Decide it from the inbox.',
  'not-acting':
    'You do not act on the tasks of this team, so you cannot message it.',
  'moved-on':
    'The task has moved on from this station. Messages here reach no one.',
  'not-on-team':
    'Your message would put the task on hold, and a hold assigns the task to you. Only members of the team can do that.',
};

export const messageRefusal = (yours: YourMessage): string | null =>
  REFUSED[yours] ?? null;

export const LINE_SETS_REPOSITORIES =
  'The line sets the repositories. Change them in the line’s configuration.';

export const formatTokens = (count: number | null): string =>
  count === null ? 'not reported' : counted(count);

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
    ? 'The run failed before the agent started.'
    : 'The run ended before the agent started.';

export const waitsOnPerson = (run: Pick<Run, 'state' | 'progress'>): boolean =>
  run.state === 'suspended' && run.progress === null;

export const runStatus = (run: Run): string | null => {
  if (run.waitingForYou) {
    return 'Waiting for you';
  }
  if (run.state === 'cancelled') {
    return 'Cancelled';
  }
  if (run.state === 'superseded') {
    return 'Superseded';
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
    (what: WaitingWork) => string
  >
> = {
  'hosts-pull': (what) =>
    `The hosts of a pull pool or a trust can take this ${what}. It starts when one of them does.`,
  'no-pool-has-room': (what) =>
    `The pools that can take this ${what} are full or not ready for its image. It starts when one of them can take it.`,
  'platform-pool-not-allowed': (what) =>
    `Only the platform pool can take this ${what}, and the operator of this deployment does not let it take runs that use secrets. Add a runner pool or a host, or ask the operator to allow it.`,
  'platform-pool-disabled': (what) =>
    `Only the platform pool can take this ${what}, and it is off for this workspace. Ask the operator of this deployment to turn it on, or add a runner pool or a host. If the ${what} uses secrets, ask the operator to allow those too.`,
  'no-pool-keeps-its-working-copies': (what) =>
    `No pool or trust keeps its working copies where this ${what} needs them. Give a pool or trust the store that the run’s working copy is in.`,
  // A judging run names no label and no image, so this reason means that no pool or host is connected.
  'no-pool-matches': (what) =>
    what === 'judging run'
      ? 'No pool or host can take this judging run. Connect one.'
      : `No pool can take this ${what}. Add a pool that has the labels and the image that the run needs, and an egress if the run uses secrets.`,
  'no-default-image': (what) =>
    `This ${what} uses the default image of a host, and no online host has one ready. It starts when one does. If this takes more than a few minutes, restart the host.`,
};

// No online host can start the run's image, as when it can't be pulled; Runners shows each host's reason (R11-P2-54).
const imageWords = (image: string | null, what: WaitingWork): string =>
  image === null
    ? WAIT_REASONS['hosts-pull'](what)
    : `No online host can start this ${what}'s image ${formatImage(image)}. Runners shows why.`;

// The words for a reason that this version of the app does not know, as from a newer control plane, are none.
const hasWords = (reason: string): reason is keyof typeof WAIT_REASONS =>
  Object.hasOwn(WAIT_REASONS, reason);

// Queued work keeps the agent it was queued with. Only a run at a station can start over, with the agent that the station has then.
const harnessWords = (agent: string, what: WaitingWork): string =>
  `No online host has ${agent} in the image that this ${what} uses. ${
    what === 'run'
      ? 'Add it to that image, start a host that has it, or change the station’s agent and start the run over.'
      : 'Add it to that image, or start a host that has it.'
  }`;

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
      harness === null ? 'the agent' : formatHarness(harnesses, harness),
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
    return 'Today';
  }
  if (days === 1) {
    return 'Yesterday';
  }
  if (days < 14) {
    return `${days} days ago`;
  }
  if (days < 56) {
    return `${Math.floor(days / 7)} weeks ago`;
  }

  const months = Math.floor(days / 30);
  return months <= 1 ? 'A month ago' : `${months} months ago`;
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
  { id: 'all', label: 'All' },
  { id: 'waiting-for-you', label: 'Waiting for you' },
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
