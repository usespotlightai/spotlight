import type {
  LinesPort,
  MaintainedLine,
  MaintainedStation,
} from '@maintenance/application/ports/lines.port';
import type {
  RouteOutcome,
  RoutesPort,
} from '@maintenance/application/ports/routes.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { addressedOf } from '@maintenance/application/services/addressed-patterns';
import type { BriefLessons } from '@maintenance/application/services/brief-lessons.service';
import type { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { SearchAgain } from '@maintenance/domain/events/pattern-searched-again.event';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import { SearchRefusedError } from '@maintenance/domain/exceptions/search-refused.error';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { AddressedCorrections } from '@maintenance/domain/services/addressed-corrections';
import {
  ensureFilesTask,
  ensureTaskChangeFits,
  ensureTaskTextGiven,
  filingStationOf,
  takesMaintenanceTasks,
} from '@maintenance/domain/services/filing-station';
import {
  type LinkedEvidence,
  listedCorrections,
  MAINTENANCE_AGENT_COMMANDS,
  maintenanceBrief,
  maintenanceTitle,
  type TaskNames,
  usageMaintenanceBrief,
  USAGE_MAINTENANCE_AGENT_COMMANDS,
  usageMaintenanceTitle,
} from '@maintenance/domain/services/maintenance-brief';
import {
  ensureSlotFree,
  filedNext,
} from '@maintenance/domain/services/maintenance-slots';
import { memoryDraftOf } from '@maintenance/domain/services/memory-draft';
import {
  fileableKindOf,
  filingKindOf,
  filingLeadOf,
  followersFiledWith,
  joinedLeadFiling,
  leadTaskOf,
  searchAskerOf,
} from '@maintenance/domain/services/pattern-links';
import { retirementReasonOf } from '@maintenance/domain/services/retirement-reason';
import { searchAgainOf } from '@maintenance/domain/services/search-again';
import { searchEvidenceOf } from '@maintenance/domain/services/search-evidence';
import { searchHypothesisOf } from '@maintenance/domain/services/search-hypothesis';
import type { ConfigSource } from '@maintenance/domain/value-objects/config-source';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternRoute } from '@maintenance/domain/value-objects/pattern-route';
import { filesTasks } from '@maintenance/domain/value-objects/usage-detector';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { unlessStopped } from '@shared-kernel/application/services/unless-stopped';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface SearchClaim {
  readonly pattern: Pattern;
  // The patterns linked to it that go to its search with it.
  readonly linked: readonly Pattern[];
  // Null when Spotlight asks by itself.
  readonly by: UserId | null;
  readonly at: Date;
  readonly source: ConfigSource | null;
  readonly again: SearchAgain | null;
  // The station of the pattern's search before this one, kept when this one does not come about.
  readonly searchedBefore: StationId | null;
}

export interface TaskEdit {
  readonly title: string | null;
  readonly description: string | null;
  readonly stationId: StationId | null;
}

const NO_EDIT: TaskEdit = { title: null, description: null, stationId: null };

const edits = (edit: TaskEdit): boolean =>
  edit.title !== null || edit.description !== null || edit.stationId !== null;

export interface TaskDraft {
  readonly title: string;
  readonly description: string;
  readonly station: MaintainedStation | null;
  readonly stations: readonly MaintainedStation[];
  readonly addressed: AddressedCorrections | null;
}

type Filing =
  | { readonly kind: 'filed'; readonly pattern: Pattern }
  | { readonly kind: 'claimed'; readonly claim: SearchClaim };

// Where a station's refusal may no longer hold: one station, a line (stationId null), or a workspace.
export type RefusalsAt =
  | { readonly lineId: LineId; readonly stationId: StationId | null }
  | { readonly workspaceId: WorkspaceId };

export class PatternFiling {
  constructor(
    private readonly patterns: PatternRepository,
    private readonly corrections: CorrectionRepository,
    private readonly lines: LinesPort,
    private readonly work: WorkPort,
    private readonly routes: RoutesPort,
    private readonly lessons: BriefLessons,
    private readonly linking: PatternLinking,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async draft(patternId: PatternId): Promise<TaskDraft> {
    const found = await this.patterns.find(patternId);
    const line = found && (await this.lines.line(found.lineId));

    if (!found || !line) {
      throw new UnknownPatternError(patternId.value);
    }

    // A linked pattern is filed with the others, under its lead.
    const onLine = await this.patterns.ofLine(found.lineId);

    ensureFilesTask(filingKindOf(found, onLine));

    const pattern = filingLeadOf(found, onLine);
    const addressed = await addressedOf(this.work, pattern);
    const { title, description } = await this.briefOf(
      pattern,
      line.source,
      addressed,
      followersFiledWith(pattern, onLine, this.clock.now()),
    );

    return {
      title,
      description,
      station: line.station,
      stations: line.stations,
      addressed,
    };
  }

  async file(
    patternId: PatternId,
    by: UserId | null,
    edit: TaskEdit = NO_EDIT,
  ): Promise<Pattern> {
    const filing = await this.transaction.inTransaction(
      async (): Promise<Filing> => {
        const { pattern, line, onLine } = await this.lockedOrUnknown(patternId);
        const now = this.clock.now();

        pattern.ensureFileable(now);

        const filesTo = fileableKindOf(pattern, onLine);

        ensureTaskChangeFits(filesTo, edits(edit));
        ensureTaskTextGiven(edit);

        switch (filesTo) {
          case 'task':
            return {
              kind: 'filed',
              pattern: await this.filedWithItsLink(
                pattern,
                line,
                onLine,
                by,
                edit,
                now,
              ),
            };
          case 'search':
            if (!by) {
              throw new PatternNotRoutableError(
                'a station search needs a person to ask for it',
              );
            }

            return this.searchFiling(pattern, line, onLine, by, now);
          case 'memory':
            return {
              kind: 'filed',
              pattern: await this.filedTo(
                pattern,
                pattern.evidence.source === 'usage'
                  ? await this.rememberedFromRuns(pattern)
                  : await this.remembered(pattern),
              ),
            };
          case 'memory-change':
            return {
              kind: 'filed',
              pattern: await this.filedTo(
                pattern,
                await this.retirementProposed(pattern),
              ),
            };
        }
      },
    );

    if (filing.kind === 'filed') {
      return filing.pattern;
    }

    const asked = await this.searched(filing.claim);

    return asked.id.equals(patternId) ? asked : this.filedWithAsker(patternId);
  }

  // A pattern whose link goes to a station search goes to the one its lead asked for: it joins that search while it runs, or the lead asks for one for them all.
  private async searchFiling(
    pattern: Pattern,
    line: MaintainedLine,
    onLine: readonly Pattern[],
    by: UserId,
    now: Date,
  ): Promise<Filing> {
    const asker = searchAskerOf(pattern, onLine);

    if (asker !== pattern && asker.leadsSearch) {
      const joined = joinedLeadFiling(pattern, asker, now);

      if (joined === pattern) {
        throw new PatternNotRoutableError(
          'a linked pattern goes to the search of the pattern it is linked to only while it waits for the team',
        );
      }

      await this.patterns.save(joined);
      return { kind: 'filed', pattern: joined };
    }

    return {
      kind: 'claimed',
      claim: await this.claimedForSearch(asker, line, by, now, onLine),
    };
  }

  private async filedWithAsker(patternId: PatternId): Promise<Pattern> {
    const filed = await this.patterns.find(patternId);

    if (!filed) {
      throw new UnknownPatternError(patternId.value);
    }

    if (filed.searchedWith === null) {
      throw new PatternNotRoutableError(
        'a linked pattern goes to the search of the pattern it is linked to, and that search left this one out',
      );
    }

    return filed;
  }

  // A line whose settings changed (a raised request limit or ceiling, say) asks again at once for the searches its stations refused, then fills its slots.
  async lineChanged(lineId: LineId, stopping?: AbortSignal): Promise<void> {
    await this.refusalsLifted(lineId, () => true);
    await this.fillSlots(lineId, stopping);
  }

  // The same, for the station patterns of one station, once a replay let go of the station's replay set.
  async stationReleased(
    lineId: LineId,
    stationId: StationId,
    stopping?: AbortSignal,
  ): Promise<void> {
    await this.refusalsAskedAgain({ lineId, stationId }, stopping);
  }

  // What a station's refusal was decided on may have changed: a search settled, a calibration was read, a month was committed or freed, or Spotlight started with rules that may decide otherwise. Each refusal it may touch is asked again at once, so the station says afresh whether, and why, it still refuses; a refusal never outlives what it was decided on (R11-P3-27).
  async refusalsAskedAgain(
    at: RefusalsAt,
    stopping?: AbortSignal,
  ): Promise<void> {
    for (const lineId of await this.linesOf(at)) {
      if (stopping?.aborted) {
        return;
      }

      if (
        await this.refusalsLifted(
          lineId,
          (each) =>
            !('lineId' in at) ||
            at.stationId === null ||
            each.mainStation.equals(at.stationId),
        )
      ) {
        await this.fillSlots(lineId, stopping);
      }
    }
  }

  private async linesOf(at: RefusalsAt): Promise<readonly LineId[]> {
    if ('lineId' in at) {
      return [at.lineId];
    }

    const now = this.clock.now();
    const asking = (
      await this.patterns.ofWorkspace(at.workspaceId, 'skip')
    ).filter(
      (each) => each.searchRefusal !== null || each.searchAskCutOff(now),
    );

    return [
      ...new Map(
        asking.map((each) => [each.lineId.value, each.lineId]),
      ).values(),
    ];
  }

  // Whether the line has searches to ask for again: a refusal was lifted here, or a stop cut off the filling after an earlier lift, which left the claim of its ask behind. A stored pattern that does not load is left out, so that it does not hold up the other refusals of the line.
  private async refusalsLifted(
    lineId: LineId,
    at: (pattern: Pattern) => boolean,
  ): Promise<boolean> {
    const lifted = (each: Pattern) => each.searchRefusal !== null && at(each);
    const onLine = await this.patterns.ofLine(lineId, 'skip');

    if (!onLine.some(lifted)) {
      const now = this.clock.now();

      return onLine.some((each) => each.searchAskCutOff(now));
    }

    await this.transaction.inTransaction(async () => {
      for (const each of await this.patterns.ofLineLocked(lineId, 'skip')) {
        if (lifted(each)) {
          await this.patterns.save(each.searchRefusalLifted());
        }
      }
    });

    return true;
  }

  // A line that files patterns itself files the highest ranked waiting ones into its free slots, each in its own transaction so that one that fails leaves the slot to the next.
  // The lock on the line's patterns keeps two fillings from filing one twice. A station pattern goes to a station search that Spotlight asks for, when the line searches by itself.
  // Once `stopping` aborts it files no other, and leaves the search it asks for: an ask may take 20 seconds. The claim keeps that pattern from a second ask until it lapses; a later filling then asks again, and joins the search if the ask that was cut off began one that still runs.
  async fillSlots(lineId: LineId, stopping?: AbortSignal): Promise<void> {
    const failed: PatternId[] = [];
    let failure: { error: unknown } | null = null;

    // Patterns of one cause are linked first, so that they go into one slot, together.
    await this.linking.linked(lineId);

    const maintained = await this.lines.line(lineId);

    if (!maintained?.files) {
      return;
    }

    const searchesOver = await this.searchesOver(lineId);

    while (!stopping?.aborted) {
      const trying: { id: PatternId | null } = { id: null };

      try {
        const next = await this.transaction.inTransaction(
          async (): Promise<Filing | null> => {
            const line = await this.lines.line(lineId);

            if (!line?.files) {
              return null;
            }

            const onLine = await this.patterns.ofLineLocked(lineId);
            const now = this.clock.now();
            const waiting = filedNext(
              onLine,
              {
                maxOpen: line.maxOpen,
                searchMaxOpen: line.searchMaxOpen,
                searchesOver,
                tasks: takesMaintenanceTasks(line.station),
                searches: line.searches,
              },
              now,
              failed,
            );

            if (!waiting) {
              return null;
            }

            trying.id = waiting.id;

            return waiting.filesTo === 'search'
              ? {
                  kind: 'claimed',
                  claim: await this.claimedForSearch(
                    waiting,
                    line,
                    null,
                    now,
                    onLine,
                  ),
                }
              : {
                  kind: 'filed',
                  pattern: await this.filedToTask(
                    waiting,
                    line,
                    onLine,
                    null,
                    NO_EDIT,
                  ),
                };
          },
        );

        if (!next) {
          break;
        }

        if (next.kind === 'claimed') {
          const searched = await unlessStopped(
            this.searchedAutomatically(next.claim),
            stopping,
          );

          if (searched.kind === 'done' && !searched.value) {
            failed.push(next.claim.pattern.id);
          }
        }
      } catch (error) {
        if (!trying.id) {
          throw error;
        }

        failed.push(trying.id);
        failure ??= { error };
      }
    }

    if (failure) {
      throw failure.error;
    }
  }

  // The patterns of the line whose station search proposed a change, ended, or is gone: they no longer hold a slot. Read before the lock, since it asks the searches; a pattern filed since holds its slot.
  private async searchesOver(lineId: LineId): Promise<PatternId[]> {
    const searched = (await this.patterns.ofLine(lineId)).filter(
      (each) => each.awaitsConfigChange,
    );
    const progress = await Promise.all(
      searched.map(async (each) => ({
        id: each.id,
        state: (
          await this.routes.progress({
            patternId: each.searchAsk,
            workspaceId: each.workspaceId,
            stationId: each.searchedStation,
          })
        ).state,
      })),
    );

    return progress
      .filter((each) => each.state !== 'searching')
      .map((each) => each.id);
  }

  private async lockedOrUnknown(patternId: PatternId): Promise<{
    pattern: Pattern;
    line: MaintainedLine;
    onLine: readonly Pattern[];
  }> {
    const locked = await this.locked(patternId);

    if (!locked) {
      throw new UnknownPatternError(patternId.value);
    }

    return locked;
  }

  private async locked(patternId: PatternId): Promise<{
    pattern: Pattern;
    line: MaintainedLine;
    onLine: readonly Pattern[];
  } | null> {
    const found = await this.patterns.find(patternId);
    const line = found && (await this.lines.line(found.lineId));

    if (!found || !line) {
      return null;
    }

    const onLine = await this.patterns.ofLineLocked(found.lineId);
    const pattern = onLine.find((each) => each.id.equals(patternId));

    return pattern ? { pattern, line, onLine } : null;
  }

  // A linked pattern is filed with its lead: into the task the lead was filed to, or into one new task for them all.
  private async filedWithItsLink(
    pattern: Pattern,
    line: MaintainedLine,
    onLine: readonly Pattern[],
    by: UserId | null,
    edit: TaskEdit,
    now: Date,
  ): Promise<Pattern> {
    const lead = filingLeadOf(pattern, onLine);
    const leadTask = leadTaskOf(lead);

    if (lead === pattern) {
      return this.filedToTask(pattern, line, onLine, by, edit);
    }

    if (leadTask !== null) {
      return this.filedTo(pattern, { kind: 'task', taskId: leadTask });
    }

    lead.ensureFileable(now);
    await this.filedToTask(lead, line, onLine, by, edit);

    const filed = await this.patterns.find(pattern.id);

    if (!filed) {
      throw new UnknownPatternError(pattern.id.value);
    }

    if (filed.state !== 'filed') {
      throw new PatternNotRoutableError(
        'a linked pattern is filed with the pattern it is linked to, and that filing left this one out',
      );
    }

    return filed;
  }

  private async filedToTask(
    pattern: Pattern,
    line: MaintainedLine,
    onLine: readonly Pattern[],
    by: UserId | null,
    edit: TaskEdit,
  ): Promise<Pattern> {
    const station = filingStationOf(line, edit.stationId);

    ensureSlotFree(onLine, line.maxOpen);

    const followers = followersFiledWith(pattern, onLine, this.clock.now());
    const brief = await this.briefOf(
      pattern,
      line.source,
      await addressedOf(this.work, pattern),
      followers,
    );
    const taskId = await this.work.file({
      lineId: pattern.lineId,
      stationId: station.id,
      title: edit.title ?? brief.title,
      description: edit.description ?? brief.description,
      filedBy: by,
      agentCommands: brief.agentCommands,
    });
    const filed = await this.filedTo(pattern, { kind: 'task', taskId });

    for (const each of followers) {
      await this.filedTo(each, { kind: 'task', taskId });
    }

    return filed;
  }

  private async linkedEvidenceOf(
    followers: readonly Pattern[],
  ): Promise<LinkedEvidence[]> {
    const linked: LinkedEvidence[] = [];

    for (const each of followers) {
      linked.push(await this.linkedOf(each));
    }

    return linked;
  }

  private async linkedOf(follower: Pattern): Promise<LinkedEvidence> {
    const { evidence } = follower;
    const reason = follower.link?.reason ?? 'The same cause';

    if (evidence.source === 'usage') {
      if (!filesTasks(evidence.detector)) {
        throw new PatternNotRoutableError(
          'a pattern from the runs goes to a task only when its cause is in the code',
        );
      }

      return {
        source: 'usage',
        summary: follower.summary,
        reason,
        detector: evidence.detector,
        finding: evidence.finding,
      };
    }

    const corrections = await this.corrections.find(
      follower.members.map((member) => member.correctionId),
    );

    return {
      source: 'corrections',
      summary: follower.summary,
      reason,
      corrections,
      names: await this.taskNamesOf(corrections),
    };
  }

  private async briefOf(
    pattern: Pattern,
    source: ConfigSource | null,
    addressed: AddressedCorrections | null,
    followers: readonly Pattern[] = [],
  ): Promise<{
    title: string;
    description: string;
    agentCommands: readonly string[];
  }> {
    const { evidence } = pattern;
    const linked = await this.linkedEvidenceOf(followers);
    // A linked pattern of corrections has the agent run the maintenance check too.
    const linkedCommands = linked.some((each) => each.source === 'corrections')
      ? MAINTENANCE_AGENT_COMMANDS
      : [];

    if (evidence.source === 'usage') {
      const { detector, finding } = evidence;

      if (!filesTasks(detector)) {
        throw new PatternNotRoutableError(
          'a pattern from the runs goes to a task only when its cause is in the code',
        );
      }

      return {
        title: usageMaintenanceTitle(detector, finding),
        description: usageMaintenanceBrief(
          detector,
          finding,
          source,
          pattern.fixRevert,
          await this.lessons.forPattern(pattern, pattern.mainStation),
          linked,
        ),
        agentCommands: [
          ...new Set([...USAGE_MAINTENANCE_AGENT_COMMANDS, ...linkedCommands]),
        ],
      };
    }

    const corrections = await this.corrections.find(
      pattern.members.map((each) => each.correctionId),
    );

    return {
      title: maintenanceTitle(pattern),
      description: maintenanceBrief(
        pattern,
        corrections,
        await this.taskNamesOf(corrections),
        source,
        addressed,
        await this.lessons.forPattern(pattern, pattern.mainStation),
        linked,
      ),
      agentCommands: MAINTENANCE_AGENT_COMMANDS,
    };
  }

  private async taskNamesOf(
    corrections: readonly Correction[],
  ): Promise<TaskNames> {
    const tasks = [];

    for (const taskId of new Map(
      listedCorrections(corrections).map((each) => [
        each.taskId.value,
        each.taskId,
      ]),
    ).values()) {
      tasks.push(await this.work.task(taskId));
    }

    return new Map(
      tasks.flatMap((task) =>
        task ? [[task.id.value, task.title] as const] : [],
      ),
    );
  }

  private async claimedForSearch(
    pattern: Pattern,
    line: MaintainedLine,
    by: UserId | null,
    now: Date,
    onLine: readonly Pattern[],
  ): Promise<SearchClaim> {
    const again = by === null ? searchAgainOf(pattern, now) : null;
    const claimed = pattern.claimedForSearch(now, by !== null);

    await this.patterns.save(claimed);
    return {
      pattern: claimed,
      linked: followersFiledWith(pattern, onLine, now),
      by,
      at: now,
      source: line.source,
      again,
      // An ask that was cut off left its own station there.
      searchedBefore:
        pattern.searchClaimedAt === null ? pattern.keptSearchStation : null,
    };
  }

  private async searched(claim: SearchClaim): Promise<Pattern> {
    let outcome: RouteOutcome;

    try {
      outcome = await this.asked(claim);
    } catch (error) {
      await this.released(claim);
      throw error;
    }

    if (outcome.outcome === 'refused') {
      await this.released(claim);
      throw new SearchRefusedError(outcome.reason);
    }

    return this.filedToSearch(claim);
  }

  // A station that refuses the search Spotlight asked for by itself leaves the pattern waiting, with why; one Spotlight could not start leaves it waiting, saying so.
  private async searchedAutomatically(claim: SearchClaim): Promise<boolean> {
    let outcome: RouteOutcome;

    try {
      outcome = await this.asked(claim);
    } catch (error) {
      await this.searchFailed(claim);
      throw error;
    }

    if (outcome.outcome === 'refused') {
      await this.transaction.inTransaction(async () => {
        const locked = await this.locked(claim.pattern.id);
        const refused = locked?.pattern.searchRefused(
          claim.at,
          outcome,
          this.clock.now(),
          claim.searchedBefore,
        );

        if (refused && refused !== locked?.pattern) {
          await this.patterns.save(refused);
        }
      });
      return false;
    }

    await this.filedToSearch(claim);
    return true;
  }

  private async searchFailed(claim: SearchClaim): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const locked = await this.locked(claim.pattern.id);
      const failed = locked?.pattern.searchFailed(
        claim.at,
        this.clock.now(),
        claim.searchedBefore,
      );

      if (failed && failed !== locked?.pattern) {
        await this.patterns.save(failed);
      }
    });
  }

  private async asked(claim: SearchClaim): Promise<RouteOutcome> {
    const { pattern, by, source } = claim;
    const worse = pattern.worseChange;

    // Asked again here: the change-worse reaction is refused while another pull request holds the station, and a pick gets one revert at most.
    if (worse) {
      await this.routes.revert({
        workspaceId: pattern.workspaceId,
        pullRequest: worse,
      });
    }

    return this.routes.search({
      patternId: pattern.id,
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      lineId: pattern.lineId,
      stationId: pattern.searchedStation,
      requester: by,
      hypothesis: searchHypothesisOf(pattern, source, claim.linked),
      evidence: searchEvidenceOf(
        pattern,
        this.clock.now(),
        await this.correctedRunsOf(pattern),
      ),
    });
  }

  // The runs a pattern's corrections fault, which a search shows its agents.
  private async correctedRunsOf(
    pattern: Pattern,
  ): Promise<readonly { runId: RunId; taskId: TaskId }[]> {
    if (pattern.source !== 'corrections') {
      return [];
    }

    return (
      await this.corrections.find(
        pattern.members.map((each) => each.correctionId),
      )
    )
      .filter((each) => each.faultsItsRun)
      .map((each) => ({ runId: each.runId, taskId: each.taskId }));
  }

  // The patterns linked to it that its search was asked for go to that search with it, those that still wait and whose corrections did not move to another station meanwhile. One left out is linked and filed on its own from the next filling on.
  private filedToSearch(claim: SearchClaim): Promise<Pattern> {
    return this.transaction.inTransaction(async () => {
      const { pattern: current, onLine } = await this.lockedOrUnknown(
        claim.pattern.id,
      );
      const now = this.clock.now();
      const filed = current.filedToSearch(claim.at, now, claim.again);

      await this.patterns.save(filed);

      for (const each of followersFiledWith(current, onLine, now)) {
        if (
          claim.linked.some((asked) => asked.id.equals(each.id)) &&
          each.canJoinSearchOf(filed)
        ) {
          await this.patterns.save(each.searchJoined(filed, now));
        }
      }

      return filed;
    });
  }

  private released(claim: SearchClaim): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.locked(claim.pattern.id);

      const released = locked?.pattern.claimReleased(
        claim.at,
        claim.searchedBefore,
      );

      if (released && released !== locked?.pattern) {
        await this.patterns.save(released);
      }
    });
  }

  private async remembered(pattern: Pattern): Promise<PatternRoute> {
    const corrections = await this.corrections.find(
      pattern.members.map((each) => each.correctionId),
    );
    const cited = [...corrections]
      .reverse()
      .find((each) => each.notePosition !== null);

    if (!cited) {
      throw new PatternNotRoutableError(
        'a memory cites a person’s message, and none of its corrections is one',
      );
    }

    const notes = corrections
      .filter((each) => each.taskId.equals(cited.taskId))
      .flatMap((each) =>
        each.notePosition === null ? [] : [each.notePosition],
      );
    const proposalId = await this.routes.remember({
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      lineId: pattern.lineId,
      taskId: cited.taskId,
      runId: cited.runId,
      cites: { from: 'person', notes },
      body: pattern.summary,
    });

    return { kind: 'memory', proposalId };
  }

  private async rememberedFromRuns(pattern: Pattern): Promise<PatternRoute> {
    const draft = memoryDraftOf(pattern);
    const proposalId = await this.routes.remember({
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      lineId: pattern.lineId,
      taskId: draft.taskId,
      runId: draft.runId,
      cites: { from: 'run', steps: draft.steps },
      body: draft.body,
    });

    return { kind: 'memory', proposalId };
  }

  private async retirementProposed(pattern: Pattern): Promise<PatternRoute> {
    const { evidence } = pattern;
    const revisionId =
      evidence.source === 'usage' ? evidence.finding.subject : null;

    if (revisionId === null) {
      throw new PatternNotRoutableError(
        'a memory change names the memory, and this pattern names none',
      );
    }

    const outcome = await this.routes.retire({
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      revisionId,
      reason: retirementReasonOf(pattern),
    });

    if (outcome.outcome === 'refused') {
      throw new PatternNotRoutableError(outcome.reason);
    }

    return {
      kind: 'memory-change',
      revisionId,
      retirementId: outcome.retirementId,
    };
  }

  private async filedTo(
    pattern: Pattern,
    route: PatternRoute,
  ): Promise<Pattern> {
    const filed = pattern.filed(route, this.clock.now());

    await this.patterns.save(filed);
    return filed;
  }
}
