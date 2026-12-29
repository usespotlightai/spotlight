import {
  type Pattern,
  teamPatternUnfiled,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import {
  type SpotlightToolFault,
  sharedFaultOf,
  spotlightToolFaultOf,
} from '@maintenance/domain/services/spotlight-tool-faults';
import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
import { toolCallOf } from '@maintenance/domain/services/usage-pattern-type';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternFilingKind } from '@maintenance/domain/value-objects/pattern-route';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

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
  // The station and the fault of a failing call that Spotlight's own tools replace.
  readonly fault: {
    readonly station: string;
    readonly fault: SpotlightToolFault;
  } | null;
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
    ? `${startOf(command, MAX_COMMAND_SHOWN)}…`
    : command;

const evidenceOf = (pattern: Pattern): LinkEvidence => {
  const { evidence } = pattern;

  if (evidence.source === 'corrections') {
    return {
      tasks: new Set(evidence.members.map((each) => each.taskId.value)),
      runs: new Set(),
      call: null,
      command: null,
      fault: null,
    };
  }

  const { finding, detector } = evidence;
  const call =
    USAGE_DETECTOR_RULES[detector].subject === 'tool' &&
    finding.subject !== null
      ? toolCallOf(detector, finding.subject)
      : null;
  const command = call ? (call.command ?? call.tool) : null;
  const fault = call ? spotlightToolFaultOf(call) : null;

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
    fault: fault === null ? null : { station: evidence.stationId.value, fault },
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

  const fault =
    left.fault !== null &&
    right.fault !== null &&
    left.fault.station === right.fault.station
      ? sharedFaultOf(left.fault.fault, right.fault.fault)
      : null;

  if (fault !== null) {
    return fault;
  }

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

// Whether it goes to a task or a station search: those are the routes a link files to. A pattern whose cause is in the code goes to a task, one whose cause is in the station config to a search.
const linkable = (pattern: Pattern): boolean =>
  pattern.filesTo === 'task' || pattern.filesTo === 'search';

// A pattern that may join a link: one that still waits to be filed, or one filed to a task or a station search that another may join.
const joinable = (pattern: Pattern): boolean =>
  linkable(pattern) &&
  (pattern.state === 'watching' ||
    pattern.state === 'surfaced' ||
    (pattern.state === 'filed' && pattern.fixedIn !== null) ||
    pattern.leadsSearch);

// A link of a pattern that waits is worked out again from its evidence; a filed pattern keeps the link it was filed with.
const open = (pattern: Pattern): boolean =>
  pattern.state === 'watching' || pattern.state === 'surfaced';

// Whether the pattern can go where the lead's link goes. A link with a pattern about the station config goes to one station search, of that station; a task already filed takes only patterns whose cause is in the code.
const takes = (lead: Pattern, pattern: Pattern): boolean => {
  if (lead.state === 'filed') {
    return pattern.filesTo === 'task';
  }

  if (pattern.filesTo === 'search' && lead.filesTo !== 'search') {
    return false;
  }

  return (
    (lead.filesTo === 'task' && pattern.filesTo === 'task') ||
    lead.stationToSearch.equals(pattern.mainStation)
  );
};

// Filed patterns lead first, then those that wait for the team, then those still watching. Among the filed, one whose own search runs leads before one in a task, wherever its cause is; among the others, one about the station config leads first. So a link with one of them goes to its search.
const leadRankOf = (pattern: Pattern): number => {
  if (!open(pattern)) {
    return pattern.leadsSearch ? 0 : 1;
  }

  return (
    (pattern.state === 'surfaced' ? 2 : 4) +
    (pattern.filesTo === 'search' ? 0 : 1)
  );
};

// The pattern a link is filed under: one already filed, else one that waits for the team, else one still watching; among each, one that goes to a station search first, then the highest ranked, then the first seen.
const leadOrder =
  (now: Date) =>
  (a: Pattern, b: Pattern): number =>
    leadRankOf(a) - leadRankOf(b) ||
    b.rank(now) - a.rank(now) ||
    (a.surfacedAt?.getTime() ?? Infinity) -
      (b.surfacedAt?.getTime() ?? Infinity) ||
    a.id.value.localeCompare(b.id.value);

// How the patterns of one line link, worked out from their evidence. Each waiting pattern joins the first lead, in lead order, whose own evidence it overlaps, so the reason always says why it goes with that lead; a pattern that overlaps none leads its own. A filed pattern never joins another, so two filed tasks never merge, and a pattern a person unlinked never joins a group that holds the other. Returns each waiting pattern's link; filed and settled ones keep theirs.
export const patternLinksOf = (
  patterns: readonly Pattern[],
  now: Date,
): PatternLinkPlan[] => {
  const ordered = patterns.filter(joinable).sort(leadOrder(now));
  const groups: { lead: Pattern; members: Pattern[] }[] = [];
  const plans: PatternLinkPlan[] = [];

  for (const pattern of ordered) {
    if (!open(pattern)) {
      // A filed pattern linked under another stays with that one's task, and leads no group of its own.
      if (pattern.link === null) {
        groups.push({ lead: pattern, members: [pattern] });
      }

      continue;
    }

    const joined = groups
      .map((group) => ({
        group,
        reason:
          group.members.some((each) => each.separatedBy(pattern)) ||
          !takes(group.lead, pattern)
            ? null
            : overlapOf(group.lead, pattern),
      }))
      .find((each) => each.reason !== null);

    if (joined !== undefined && joined.reason !== null) {
      joined.group.members.push(pattern);
      plans.push({
        pattern,
        link: { to: joined.group.lead, reason: joined.reason },
      });
    } else {
      groups.push({ lead: pattern, members: [pattern] });
      plans.push({ pattern, link: null });
    }
  }

  return plans.sort((a, b) =>
    a.pattern.id.value.localeCompare(b.pattern.id.value),
  );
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

// The lead and the patterns linked to it: those filed together with the pattern.
export const linkGroupOf = (
  pattern: Pattern,
  patterns: readonly Pattern[],
): Pattern[] => {
  const lead = leadOf(pattern, patterns);

  return [lead, ...followersOf(lead, patterns)];
};

// The task a pattern linked under the lead joins: the one the lead is filed to, while it is filed.
export const leadTaskOf = (lead: Pattern): TaskId | null =>
  lead.state === 'filed' ? lead.fixedIn : null;

// A pattern linked under a lead filed to a task joins that task once it waits for the team; one linked under a lead whose station search runs joins that search.
export const joinedLeadFiling = (
  pattern: Pattern,
  lead: Pattern,
  now: Date,
): Pattern => {
  if (pattern.state !== 'surfaced' || pattern.filingBlock(now) !== null) {
    return pattern;
  }

  const taskId = leadTaskOf(lead);

  if (taskId !== null) {
    return pattern.filed({ kind: 'task', taskId }, now);
  }

  return lead.leadsSearch ? pattern.searchJoined(lead, now) : pattern;
};

// The pattern it goes with when it is filed: its lead while the lead takes it, else itself. A lead does not take one retyped or moved to another station since the line was last linked, and takes none once it is done, as when a person dismissed it.
const goesWith = (pattern: Pattern, patterns: readonly Pattern[]): Pattern => {
  const lead = leadOf(pattern, patterns);

  return lead !== pattern &&
    linkable(pattern) &&
    joinable(lead) &&
    takes(lead, pattern)
    ? lead
    : pattern;
};

// Where filing the pattern sends it: where its link goes, which is where its lead goes while the lead takes it.
export const filingKindOf = (
  pattern: Pattern,
  patterns: readonly Pattern[],
): PatternFilingKind => goesWith(pattern, patterns).filesTo;

// Where filing sends it, for a pattern that is filed at all.
export const fileableKindOf = (
  pattern: Pattern,
  patterns: readonly Pattern[],
): Exclude<PatternFilingKind, 'team'> => {
  const kind = filingKindOf(pattern, patterns);

  if (kind === 'team') {
    throw teamPatternUnfiled();
  }

  return kind;
};

// The pattern a task for this one is filed under: its lead, when it goes to a task with it, else itself.
export const filingLeadOf = (
  pattern: Pattern,
  patterns: readonly Pattern[],
): Pattern => {
  const lead = goesWith(pattern, patterns);

  return lead.filesTo === 'task' ? lead : pattern;
};

// The pattern a station search for this one is asked for: its lead, when it goes to a search with it, else itself.
export const searchAskerOf = (
  pattern: Pattern,
  patterns: readonly Pattern[],
): Pattern => {
  const lead = goesWith(pattern, patterns);

  return lead.filesTo === 'search' ? lead : pattern;
};

const SEARCH_FOR_ALL =
  'One station search, since one cause is in the station config';
const SEARCH_OF_STATION = 'One station search, as all are about its config';
const ONE_TASK = 'One task, since each cause is in the code';

// Where a link of patterns goes and why, in one short line; null for a pattern not linked to another.
export const linkRouteOf = (
  pattern: Pattern,
  patterns: readonly Pattern[],
): string | null => {
  const group = linkGroupOf(pattern, patterns);
  const lead = leadOf(pattern, patterns);

  if (group.length < 2) {
    return null;
  }

  if (lead.filesTo !== 'search') {
    return ONE_TASK;
  }

  return group.some((each) => each.filesTo !== 'search')
    ? SEARCH_FOR_ALL
    : SEARCH_OF_STATION;
};

// The station searches the patterns of a workspace no longer wait for at the station: those asked for by a pattern about the station config that left its search, unless another pattern of its link still follows it.
export const searchesLeftAt = (
  patterns: readonly Pattern[],
  stationId: StationId,
): PatternId[] => {
  const followed = patterns
    .filter((each) => each.waitsForSearchAt(stationId))
    .map((each) => each.searchAsk);

  return patterns
    .filter(
      (each) =>
        each.type === 'station' &&
        !each.waitsForSearchAt(stationId) &&
        !followed.some((ask) => ask.equals(each.id)),
    )
    .map((each) => each.id);
};

// The patterns linked to the lead that go into its task with it: those that wait and could be filed now.
export const followersFiledWith = (
  lead: Pattern,
  patterns: readonly Pattern[],
  now: Date,
): Pattern[] =>
  followersOf(lead, patterns).filter(
    (each) =>
      (each.state === 'surfaced' || each.state === 'watching') &&
      each.filingBlock(now) === null,
  );

// The patterns that follow station searches, those that asked for one before those that went to another's. A pattern that went to another's search and is back with the team is linked again while the one that asked still leads that search, and joins it again: so the one that asked settles first.
export const searchAskersFirst = (patterns: readonly Pattern[]): Pattern[] =>
  [...patterns].sort(
    (a, b) => Number(a.searchedWith !== null) - Number(b.searchedWith !== null),
  );

// The patterns filed to one task, the lead first: the one not linked under another.
export const leadFirst = (filed: readonly Pattern[]): Pattern[] =>
  [...filed].sort(
    (a, b) =>
      Number(a.link !== null) - Number(b.link !== null) ||
      a.id.value.localeCompare(b.id.value),
  );

export interface PatternUnlinking {
  // The pattern a person unlinked, separated from the others of its group.
  readonly separated: Pattern;
  // The others it is separated from that change with it.
  readonly others: readonly Pattern[];
}

// A person unlinks a pattern from the others of its group: it is filed on its own from now on, and never linked to them again. Unlinking the lead leaves the others linked to each other: they move under the next of them once the line is linked again.
export const unlinkingOf = (
  pattern: Pattern,
  patterns: readonly Pattern[],
): PatternUnlinking => {
  const lead = leadOf(pattern, patterns);
  const group = linkGroupOf(pattern, patterns).filter(
    (each) => !each.id.equals(pattern.id),
  );

  if (group.length === 0) {
    throw new InvalidPatternError(
      'is unlinked only while it is linked to another pattern',
    );
  }

  return {
    separated: pattern.separated(group),
    others:
      lead === pattern
        ? group.map((each) => each.separated([pattern]))
        : [lead.separated([pattern])],
  };
};
