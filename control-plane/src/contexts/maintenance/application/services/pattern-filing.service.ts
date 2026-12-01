import type {
  LinesPort,
  MaintainedLine,
  MaintainedStation,
} from '@maintenance/application/ports/lines.port';
import type { RoutesPort } from '@maintenance/application/ports/routes.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { filingStationOf } from '@maintenance/domain/services/filing-station';
import {
  maintenanceBrief,
  maintenanceTitle,
  usageMaintenanceBrief,
  usageMaintenanceTitle,
} from '@maintenance/domain/services/maintenance-brief';
import {
  ensureSlotFree,
  slotsFull,
} from '@maintenance/domain/services/maintenance-slots';
import { memoryDraftOf } from '@maintenance/domain/services/memory-draft';
import { retirementReasonOf } from '@maintenance/domain/services/retirement-reason';
import { searchHypothesisOf } from '@maintenance/domain/services/search-hypothesis';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternRoute } from '@maintenance/domain/value-objects/pattern-route';
import { filesTasks } from '@maintenance/domain/value-objects/usage-detector';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const searchedStation = (pattern: Pattern): StationId => {
  const { evidence } = pattern;

  if (evidence.source === 'usage') {
    return evidence.stationId;
  }

  const counts = new Map<string, { id: StationId; count: number }>();

  for (const member of evidence.members) {
    const seen = counts.get(member.stationId.value);
    counts.set(member.stationId.value, {
      id: member.stationId,
      count: (seen?.count ?? 0) + 1,
    });
  }

  return [...counts.values()].sort((a, b) => b.count - a.count)[0].id;
};

interface SearchClaim {
  readonly pattern: Pattern;
  readonly by: UserId;
  readonly at: Date;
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
}

type Filing =
  | { readonly kind: 'filed'; readonly pattern: Pattern }
  | { readonly kind: 'claimed'; readonly claim: SearchClaim };

export class PatternFiling {
  constructor(
    private readonly patterns: PatternRepository,
    private readonly corrections: CorrectionRepository,
    private readonly lines: LinesPort,
    private readonly work: WorkPort,
    private readonly routes: RoutesPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async draft(patternId: PatternId): Promise<TaskDraft> {
    const pattern = await this.patterns.find(patternId);
    const line = pattern && (await this.lines.line(pattern.lineId));

    if (!pattern || !line) {
      throw new UnknownPatternError(patternId.value);
    }

    if (pattern.filesTo !== 'task') {
      throw new PatternNotRoutableError(
        'only a pattern whose cause is in the code goes to a task',
      );
    }

    return {
      ...(await this.briefOf(pattern)),
      station: line.station,
      stations: line.stations,
    };
  }

  async file(
    patternId: PatternId,
    by: UserId | null,
    edit: TaskEdit = NO_EDIT,
  ): Promise<Pattern> {
    const filing = await this.transaction.inTransaction(
      async (): Promise<Filing> => {
        const locked = await this.lockedOrUnknown(patternId);
        const { line, onLine } = locked;
        const now = this.clock.now();
        const pattern = locked.pattern.broughtForward(now);

        pattern.ensureFileable(now);

        if (pattern.filesTo !== 'task' && edits(edit)) {
          throw new PatternNotRoutableError(
            'only a task can be changed before it is filed',
          );
        }

        switch (pattern.filesTo) {
          case 'task':
            return {
              kind: 'filed',
              pattern: await this.filedToTask(pattern, line, onLine, by, edit),
            };
          case 'search':
            return {
              kind: 'claimed',
              claim: await this.claimedForSearch(pattern, by, now),
            };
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
          case 'team':
            return {
              kind: 'filed',
              pattern: await this.filedTo(pattern, { kind: 'team' }),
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

    return filing.kind === 'filed'
      ? filing.pattern
      : this.searched(filing.claim);
  }

  fileAutomatically(patternId: PatternId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.locked(patternId);

      if (
        !locked?.line.files ||
        locked.pattern.type !== 'codebase' ||
        locked.pattern.state !== 'surfaced' ||
        !locked.line.station
      ) {
        return;
      }

      if (slotsFull(locked.onLine, locked.line.maxOpen)) {
        return;
      }

      await this.filedToTask(
        locked.pattern,
        locked.line,
        locked.onLine,
        null,
        NO_EDIT,
      );
    });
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

  private async filedToTask(
    pattern: Pattern,
    line: MaintainedLine,
    onLine: readonly Pattern[],
    by: UserId | null,
    edit: TaskEdit,
  ): Promise<Pattern> {
    const station = filingStationOf(line, edit.stationId);

    ensureSlotFree(onLine, line.maxOpen);

    const brief = await this.briefOf(pattern);
    const taskId = await this.work.file({
      lineId: pattern.lineId,
      stationId: station.id,
      title: edit.title ?? brief.title,
      description: edit.description ?? brief.description,
      filedBy: by,
    });

    return this.filedTo(pattern, { kind: 'task', taskId });
  }

  private async briefOf(
    pattern: Pattern,
  ): Promise<{ title: string; description: string }> {
    const { evidence } = pattern;

    if (evidence.source === 'usage') {
      const { detector, finding } = evidence;

      if (!filesTasks(detector)) {
        throw new PatternNotRoutableError(
          'a pattern from the runs goes to a task only when its cause is in the code',
        );
      }

      return {
        title: usageMaintenanceTitle(detector, finding),
        description: usageMaintenanceBrief(detector, finding),
      };
    }

    const corrections = await this.corrections.find(
      pattern.members.map((each) => each.correctionId),
    );

    return {
      title: maintenanceTitle(pattern),
      description: maintenanceBrief(pattern, corrections),
    };
  }

  private async claimedForSearch(
    pattern: Pattern,
    by: UserId | null,
    now: Date,
  ): Promise<SearchClaim> {
    if (!by) {
      throw new PatternNotRoutableError(
        'a station search needs a person to ask for it',
      );
    }

    const claimed = pattern.claimedForSearch(now);

    await this.patterns.save(claimed);
    return { pattern: claimed, by, at: now };
  }

  private async searched(claim: SearchClaim): Promise<Pattern> {
    const { pattern, by, at } = claim;
    const outcome = await this.routes
      .search({
        patternId: pattern.id,
        workspaceId: pattern.workspaceId,
        teamId: pattern.teamId,
        lineId: pattern.lineId,
        stationId: searchedStation(pattern),
        requester: by,
        hypothesis: searchHypothesisOf(pattern),
      })
      .catch(async (error: unknown) => {
        await this.released(claim);
        throw error;
      });

    if (outcome.outcome === 'refused') {
      await this.released(claim);
      throw new PatternNotRoutableError(outcome.reason);
    }

    return this.transaction.inTransaction(async () => {
      const { pattern: current } = await this.lockedOrUnknown(pattern.id);
      const filed = current.filedToSearch(at, this.clock.now());

      await this.patterns.save(filed);
      return filed;
    });
  }

  private released(claim: SearchClaim): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.locked(claim.pattern.id);

      const released = locked?.pattern.claimReleased(claim.at);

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
    const memoryId = await this.routes.remember({
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      lineId: pattern.lineId,
      taskId: cited.taskId,
      runId: cited.runId,
      cites: { from: 'person', notes },
      body: pattern.summary,
    });

    return { kind: 'memory', memoryId };
  }

  private async rememberedFromRuns(pattern: Pattern): Promise<PatternRoute> {
    const draft = memoryDraftOf(pattern);
    const memoryId = await this.routes.remember({
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      lineId: pattern.lineId,
      taskId: draft.taskId,
      runId: draft.runId,
      cites: { from: 'run', steps: draft.steps },
      body: draft.body,
    });

    return { kind: 'memory', memoryId };
  }

  private async retirementProposed(pattern: Pattern): Promise<PatternRoute> {
    const { evidence } = pattern;
    const memoryId =
      evidence.source === 'usage' ? evidence.finding.subject : null;

    if (memoryId === null) {
      throw new PatternNotRoutableError(
        'a memory change names the memory, and this pattern names none',
      );
    }

    const outcome = await this.routes.retire({
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      memoryId,
      reason: retirementReasonOf(pattern),
    });

    if (outcome.outcome === 'refused') {
      throw new PatternNotRoutableError(outcome.reason);
    }

    return { kind: 'memory-change', memoryId, upkeepId: outcome.upkeepId };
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
