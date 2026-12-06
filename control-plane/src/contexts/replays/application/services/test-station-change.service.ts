import type { LinesPort } from '@replays/application/ports/lines.port';
import type { PatternAimsPort } from '@replays/application/ports/pattern-aims.port';
import { ImproveStation } from '@replays/application/rendering/improve-station';
import { StationChangeTestAnswer } from '@replays/application/rendering/station-change-test-answer';
import { patternAimOf } from '@replays/application/services/pattern-aim-of';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import {
  admitsStation,
  stationChangeTestModeOf,
  testsPatternIn,
} from '@replays/domain/services/station-change-test';
import type { JsonObject } from '@shared-kernel/domain/json-value';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface ImprovedStationTarget {
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly lineKey: string;
  readonly lineName: string;
  readonly stationId: StationId;
  readonly stationKey: string;
  readonly stationName: string;
}

export interface ImprovingChat {
  readonly workspaceId: WorkspaceId;
  readonly startedBy: UserId;
  readonly target: ImprovedStationTarget | null;
}

export interface StationChangeTestInputs {
  readonly line: string | null;
  readonly station: string | null;
  readonly mode: string | null;
  readonly name: string | null;
  readonly hypothesis: string | null;
  readonly config: string | null;
  // The pattern the change fixes, by its id: the test replays the pattern's tasks and compares on its signal.
  readonly pattern?: string | null;
}

export interface StationChangeOffer {
  readonly offered: boolean;
  readonly briefing: string | null;
}

const fieldsOf = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export class TestStationChange {
  constructor(
    private readonly tests: Pick<StationChangeTests, 'request'>,
    private readonly lines: Pick<LinesPort, 'namedStation'>,
    private readonly aims: PatternAimsPort,
  ) {}

  async offerFor(chat: ImprovingChat): Promise<StationChangeOffer> {
    const target = chat.target;

    if (!target) {
      return { offered: false, briefing: null };
    }

    return {
      offered: true,
      briefing: ImproveStation.section(
        target.stationName,
        await this.lines.namedStation(target.lineId, target.stationId),
      ),
    };
  }

  async call(
    chat: ImprovingChat,
    inputs: StationChangeTestInputs,
  ): Promise<JsonObject> {
    const target = chat.target;

    if (!target) {
      return StationChangeTestAnswer.refused(
        'not-improving',
        'This chat does not improve a station.',
      );
    }
    if (!admitsStation(target, inputs)) {
      return StationChangeTestAnswer.refused(
        'other-station',
        `This chat improves only the ${target.stationName} station (${target.stationKey}) on the ${target.lineName} line (${target.lineKey}).`,
      );
    }

    const mode = stationChangeTestModeOf(inputs.mode);

    if (!mode) {
      return StationChangeTestAnswer.refused(
        'invalid-mode',
        `Mode ${inputs.mode} is not known. Use test or search.`,
      );
    }

    const patternId = inputs.pattern ?? null;
    const found =
      patternId === null
        ? null
        : await this.aims.ofPattern({
            workspaceId: chat.workspaceId.value,
            teamId: target.teamId.value,
            patternId,
          });

    if (found?.kind === 'unknown') {
      return StationChangeTestAnswer.refused(
        'unknown-pattern',
        `The team has no pattern ${patternId ?? ''}.`,
      );
    }
    if (found?.kind === 'not-replayable') {
      return StationChangeTestAnswer.refused(
        'pattern-not-replayable',
        'A replay can’t show this pattern, so only its live rate can prove a fix.',
      );
    }
    if (found && !testsPatternIn(mode)) {
      return StationChangeTestAnswer.refused(
        'pattern-not-replayable',
        'A fix for a pattern is tested in test mode only.',
      );
    }

    const pattern = found?.kind === 'found' ? found.pattern : null;

    return StationChangeTestAnswer.of(
      await this.tests.request({
        workspaceId: chat.workspaceId,
        teamId: target.teamId,
        lineId: target.lineId,
        stationId: target.stationId,
        requester: chat.startedBy,
        mode,
        name: inputs.name ?? '',
        hypothesis: inputs.hypothesis ?? '',
        fields: fieldsOf(inputs.config ?? ''),
        pattern: pattern && patternAimOf(pattern),
      }),
    );
  }
}
