import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
import { toolCallOf } from '@maintenance/domain/services/usage-pattern-type';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

// Two patterns found on this many of the same tasks, and on most of each one's tasks, have the same cause.
const MIN_SHARED_TASKS = 3;

// Two patterns found in this many of the same runs have the same cause.
const MIN_SHARED_RUNS = 2;

const MAX_COMMAND_SHOWN = 60;

interface LinkEvidence {
  readonly tasks: ReadonlySet<string>;
  readonly runs: ReadonlySet<string>;
  // The station, tool and command of a pattern of failing or repeated tool calls.
  readonly call: string | null;
  readonly command: string | null;
}

export interface PatternLinkPlan {
  readonly pattern: Pattern;
  // The pattern it is filed with and why, or null when it stands alone.
  readonly link: { readonly to: Pattern; readonly reason: string } | null;
}

const normalized = (text: string): string =>
  text.trim().replace(/\s+/g, ' ').toLowerCase();

const shown = (command: string): string =>
  command.length > MAX_COMMAND_SHOWN
    ? `${command.slice(0, MAX_COMMAND_SHOWN)}…`
    : command;

const evidenceOf = (pattern: Pattern): LinkEvidence => {
  const { evidence } = pattern;

  if (evidence.source === 'corrections') {
    return {
      tasks: new Set(evidence.members.map((each) => each.taskId.value)),
      runs: new Set(),
      call: null,
      command: null,
    };
  }

  const { finding, detector } = evidence;
  const call =
    USAGE_DETECTOR_RULES[detector].subject === 'tool' &&
    finding.subject !== null
      ? toolCallOf(detector, finding.subject)
      : null;
  const command = call ? (call.command ?? call.tool) : null;

  return {
    tasks: new Set([
      ...finding.namedTasks.map((each) => each.taskId.value),
      ...finding.examples.map((each) => each.taskId.value),
    ]),
    runs: new Set(finding.examples.map((each) => each.runId.value)),
    call:
      call !== null && nonEmpty(command)
        ? JSON.stringify([
            evidence.stationId.value,
            normalized(call.tool),
            normalized(command),
          ])
        : null,
    command,
  };
};

const sharedOf = (a: ReadonlySet<string>, b: ReadonlySet<string>): number =>
  [...a].filter((each) => b.has(each)).length;

// Why two patterns have the same cause, from their evidence alone, or null. Two patterns of corrections are compared by what they say, when corrections are grouped, never here.
export const overlapOf = (a: Pattern, b: Pattern): string | null => {
  if (a.source === 'corrections' && b.source === 'corrections') {
    return null;
  }

  const left = evidenceOf(a);
  const right = evidenceOf(b);
  const tasks = sharedOf(left.tasks, right.tasks);
  const runs = sharedOf(left.runs, right.runs);

  if (
    left.call !== null &&
    left.call === right.call &&
    left.command !== null &&
    (tasks > 0 || runs > 0)
  ) {
    return `Same failing command, ${shown(left.command)}, on the same tasks`;
  }

  if (runs >= MIN_SHARED_RUNS) {
    return `Seen in the same ${counted(runs, 'run', 'runs')}`;
  }

  const either = new Set([...left.tasks, ...right.tasks]).size;
  const sameStation = a.stations.some((one) =>
    b.stations.some((other) => one.equals(other)),
  );

  // Most of each one's tasks, at a station of both, so that a pattern seen on every task does not take in all the others.
  return sameStation && tasks >= MIN_SHARED_TASKS && tasks * 2 > either
    ? `Seen on the same ${counted(tasks, 'task', 'tasks')}`
    : null;
};

// A pattern that may join a link: one that still waits to be filed, or one filed to a task that another may join. Only patterns whose cause is in the code go to a task.
const joinable = (pattern: Pattern): boolean =>
  pattern.filesTo === 'task' &&
  (pattern.state === 'watching' ||
    pattern.state === 'surfaced' ||
    (pattern.state === 'filed' && pattern.fixedIn !== null));

// A link of a pattern that waits is worked out again from its evidence; a filed pattern keeps the link it was filed with.
const open = (pattern: Pattern): boolean =>
  pattern.state === 'watching' || pattern.state === 'surfaced';

const STATE_ORDER: Readonly<Record<string, number>> = {
  filed: 0,
  surfaced: 1,
  watching: 2,
};

// The pattern a link is filed under: one already filed, else one that waits for the team, the highest ranked, then the first seen.
const leadOrder =
  (now: Date) =>
  (a: Pattern, b: Pattern): number =>
    (STATE_ORDER[a.state] ?? 3) - (STATE_ORDER[b.state] ?? 3) ||
    b.rank(now) - a.rank(now) ||
    (a.surfacedAt?.getTime() ?? Infinity) -
      (b.surfacedAt?.getTime() ?? Infinity) ||
    a.id.value.localeCompare(b.id.value);

interface Edge {
  readonly a: Pattern;
  readonly b: Pattern;
  readonly reason: string;
}

// How the patterns of one line link, worked out from their evidence: the patterns whose evidence overlaps go together, under one lead, unless a person unlinked them. A group holds at most one filed pattern, so two filed tasks never merge. Returns each waiting pattern's link; filed and settled ones keep theirs.
export const patternLinksOf = (
  patterns: readonly Pattern[],
  now: Date,
): PatternLinkPlan[] => {
  const candidates = patterns
    .filter(joinable)
    .sort((a, b) => a.id.value.localeCompare(b.id.value));
  const edges: Edge[] = [];

  for (const [index, a] of candidates.entries()) {
    for (const b of candidates.slice(index + 1)) {
      if (!open(a) && !open(b)) {
        continue;
      }

      const reason = a.separatedBy(b) ? null : overlapOf(a, b);

      if (reason !== null) {
        edges.push({ a, b, reason });
      }
    }
  }

  // The links a filed pattern was filed with hold, so its waiting followers stay with it while their evidence still overlaps.
  const groupOf = new Map<string, Pattern[]>(
    candidates.map((each) => [each.id.value, [each]]),
  );
  const merged = (a: Pattern, b: Pattern): boolean => {
    const left = groupOf.get(a.id.value) ?? [a];
    const right = groupOf.get(b.id.value) ?? [b];

    if (left === right) {
      return false;
    }

    const filed = [...left, ...right].filter((each) => !open(each));
    const apart = left.some((one) =>
      right.some((other) => one.separatedBy(other)),
    );

    if (filed.length > 1 || apart) {
      return false;
    }

    const group = [...left, ...right];

    for (const each of group) {
      groupOf.set(each.id.value, group);
    }

    return true;
  };
  const reasonOf = new Map<string, string>();

  for (const edge of edges) {
    if (merged(edge.a, edge.b)) {
      reasonOf.set(
        edge.a.id.value,
        reasonOf.get(edge.a.id.value) ?? edge.reason,
      );
      reasonOf.set(
        edge.b.id.value,
        reasonOf.get(edge.b.id.value) ?? edge.reason,
      );
    }
  }

  return candidates.filter(open).map((pattern) => {
    const group = groupOf.get(pattern.id.value) ?? [pattern];
    const lead = [...group].sort(leadOrder(now))[0];

    if (group.length < 2 || lead === pattern) {
      return { pattern, link: null };
    }

    return {
      pattern,
      link: {
        to: lead,
        reason: reasonOf.get(pattern.id.value) ?? 'The same cause',
      },
    };
  });
};

// The patterns filed together with the lead: those linked to it.
export const followersOf = (
  lead: Pattern,
  patterns: readonly Pattern[],
): Pattern[] =>
  patterns.filter(
    (each) => !each.id.equals(lead.id) && each.link?.to.equals(lead.id),
  );

// The lead of a pattern's link among the patterns of its line, or the pattern itself.
export const leadOf = (
  pattern: Pattern,
  patterns: readonly Pattern[],
): Pattern => {
  const to: PatternId | undefined = pattern.link?.to;

  return (to && patterns.find((each) => each.id.equals(to))) ?? pattern;
};
