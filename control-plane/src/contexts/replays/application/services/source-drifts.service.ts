import { ConfigFolderTooLargeError } from '@replays/application/errors/config-folder-too-large.error';
import type { ConfigRepositoryPort } from '@replays/application/ports/config-repository.port';
import type { LinesPort } from '@replays/application/ports/lines.port';
import type { PeoplePort } from '@replays/application/ports/people.port';
import type { StationSourceEditorPort } from '@replays/application/ports/station-source-editor.port';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import {
  SOURCE_DRIFT_READS,
  type SourceDrift,
} from '@replays/domain/value-objects/source-drift';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const UNKNOWN: SourceDrift = { kind: 'unknown' };

export interface StationSourceDrifts {
  // With a change that is known already, also whether that one can be written.
  of(
    lineId: LineId,
    stationId: StationId,
    candidate?: StationBlock,
  ): Promise<SourceDrift>;
}

export class SourceDrifts implements StationSourceDrifts {
  constructor(
    private readonly lines: LinesPort,
    private readonly stations: StationConfigs,
    private readonly people: PeoplePort,
    private readonly configs: ConfigRepositoryPort,
    private readonly editor: StationSourceEditorPort,
    private readonly pullRequests: Pick<
      ConfigPullRequestRepository,
      'madeFilesAt'
    >,
    private readonly logger: LoggerPort,
  ) {}

  // An edit that changes nothing, or what the candidate changes, run against the file at the head of the default branch: what it finds drifted is what the live config was not applied from.
  async of(
    lineId: LineId,
    stationId: StationId,
    candidate?: StationBlock,
  ): Promise<SourceDrift> {
    const [station, live] = await Promise.all([
      this.lines.station(lineId, stationId),
      this.stations.live(lineId, stationId),
    ]);
    const source = station?.source;

    if (!station || !live || !source) {
      return UNKNOWN;
    }

    const teamKey = await this.people.teamKey(station.teamId);
    const repository = source.repository.value;
    const { path } = source;

    if (!nonEmpty(teamKey)) {
      return UNKNOWN;
    }

    try {
      const file = await this.configs.fileAt(
        station.workspaceId,
        source.repository,
        path,
      );

      if (!file) {
        return {
          kind: 'unwritable',
          repository,
          path,
          reason: `The file ${path} is not on the default branch of ${repository}.`,
        };
      }

      const edited = await this.editor.edited({
        file: { path, content: file.content },
        teamId: station.teamId.value,
        teamKey,
        lineKey: station.lineKey,
        stationKey: station.key,
        seed: live.block,
        candidate: candidate ?? live.block,
        configFiles: (
          await this.configs.filesUnder(
            station.workspaceId,
            source.repository,
            path.slice(0, Math.max(path.lastIndexOf('/'), 0)),
            file.commit,
            SOURCE_DRIFT_READS,
          )
        ).filter((each) => each.path !== path),
        repositoryPaths: await this.configs.pathsAt(
          station.workspaceId,
          source.repository,
          file.commit,
        ),
        madeFiles: await this.pullRequests.madeFilesAt(
          stationId,
          source.repository,
        ),
      });

      if (!edited.ok) {
        return {
          kind: 'unwritable',
          repository,
          path,
          reason: edited.reason.message,
        };
      }

      return edited.drifted.length > 0
        ? {
            kind: 'drifted',
            repository,
            path,
            fields: edited.drifted.map((each) => each.field),
          }
        : { kind: 'matches' };
    } catch (error) {
      // Not checked is not the same as matching: it is said as plainly as a source that could not be read, and the config pull request checks again.
      if (error instanceof ConfigFolderTooLargeError) {
        this.logger.warn(
          { stationId: stationId.value, reason: error.message },
          'Spotlight did not check the declared source of the station for drift, as its folder holds too many files to read, so it searches without checking it',
        );
        return UNKNOWN;
      }

      this.logger.warn(
        { err: error, stationId: stationId.value },
        'Spotlight could not read the declared source of the station, so it searches without checking it',
      );
      return UNKNOWN;
    }
  }
}
