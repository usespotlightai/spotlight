import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type { RunSpecShape } from '@runs/application/contracts/run-spec.contract';
import type {
  HarnessLaunchPort,
  PreparedHarness,
  SkillsHome,
} from '@runs/application/ports/harness-launch.port';
import type { BoundSecretsPort } from '@secrets/application/ports/bound-secrets.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { ReadySkillFolder } from '@work/application/dto/ready-skill.dto';
import { BoundSecretMapper } from '@work/application/mappers/bound-secret.mapper';
import { ReadyProfileMapper } from '@work/application/mappers/ready-profile.mapper';
import { ReadySkillMapper } from '@work/application/mappers/ready-skill.mapper';
import { RunCheckoutsMapper } from '@work/application/mappers/run-checkouts.mapper';
import { RunSpecPartsMapper } from '@work/application/mappers/run-spec-parts.mapper';
import { skillFilesOf } from '@work/application/mappers/skill-files.mapper';
import type { BuiltInSkillsPort } from '@work/application/ports/built-in-skills.port';
import type { ContentHashPort } from '@work/application/ports/content-hash.port';
import type { HarnessCataloguePort } from '@work/application/ports/harness-catalogue.port';
import type {
  PlannedMemorySet,
  StationMemoriesPort,
  StationMemory,
} from '@work/application/ports/station-memories.port';
import type { StationProfilesPort } from '@work/application/ports/station-profiles.port';
import { Attached } from '@work/application/rendering/attached';
import type { RunCatalog } from '@work/application/services/run-catalog.service';
import type { StationSkills } from '@work/application/services/station-skills.service';
import { skillsForTools } from '@work/domain/services/enabled-for-run';
import {
  handoverOf,
  type OrderedAt,
  orderAt,
  type RunLaunch,
  type RunOrder,
} from '@work/domain/services/run-order';
import { RunReadying } from '@work/domain/services/run-readying';
import { stationConfigOf } from '@work/domain/services/station-config-of';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { BoundSecret } from '@work/domain/value-objects/bound-secret';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { ReadyProfile } from '@work/domain/value-objects/ready-profile';
import type { StationConfig } from '@work/domain/value-objects/station-config.vo';
import type { Station } from '@work/domain/value-objects/station.vo';

export interface Ordered {
  readonly station: Station | null;
  readonly order: RunOrder;
  readonly prepared: PreparedHarness;
  readonly home: SkillsHome;
  readonly folders: readonly ReadySkillFolder[];
  readonly catalogTools: readonly DeclaredTool[];
  readonly memoryFiles: readonly StationMemory[];
}

export interface Laid {
  readonly briefing: string;
  readonly drivenByAPerson: boolean;
  readonly naming: string;
  readonly attachments: readonly Attachment[];
  readonly skillHomes: readonly string[];
  readonly settingFiles: readonly string[];
}

const laidOut = (
  { order, prepared, home, folders }: Ordered,
  laid: Laid,
): RunSpecShape => ({
  checkouts: RunCheckoutsMapper.toRun(order.checkouts),
  command: RunSpecPartsMapper.traced(prepared.command, laid.naming),
  briefing: laid.briefing,
  handover: RunSpecPartsMapper.handover(
    handoverOf(order, laid.drivenByAPerson),
  ),
  resume: RunSpecPartsMapper.resume(order.resume),
  skills: skillFilesOf(folders, home),
  skillHomes: laid.skillHomes,
  attachments: Attached.shapes(laid.attachments),
  diffs: order.diffs,
  ...(nonEmpty(order.check) ? { check: order.check } : {}),
  ...(prepared.setup ? { harnessSetup: prepared.setup } : {}),
  settingFiles: laid.settingFiles,
});

export class StationOrdering {
  constructor(
    private readonly harnesses: HarnessCataloguePort,
    private readonly launch: HarnessLaunchPort,
    private readonly builtInSkills: BuiltInSkillsPort,
    private readonly teamSkills: StationSkills,
    private readonly catalog: RunCatalog,
    private readonly profiles: StationProfilesPort,
    private readonly hash: ContentHashPort,
    private readonly bound: BoundSecretsPort,
    private readonly connections: WorkspaceConnectionsPort,
    private readonly memories: StationMemoriesPort,
  ) {}

  ordered(
    line: LineMap,
    at: OrderedAt,
    toolsOnMarks: readonly Tool[],
    plannedMemories: readonly PlannedMemorySet[] = [],
  ): Promise<Ordered | null> {
    return this.orderedAs(
      line,
      at,
      RunReadying.asATaskRun,
      toolsOnMarks,
      plannedMemories,
    );
  }

  orderedForTrial(
    line: LineMap,
    at: OrderedAt,
    toolsOnMarks: readonly Tool[],
    plannedMemories: readonly PlannedMemorySet[],
  ): Promise<Ordered | null> {
    return this.orderedAs(
      line,
      at,
      RunReadying.asATrial,
      toolsOnMarks,
      plannedMemories,
    );
  }

  private async orderedAs(
    line: LineMap,
    at: OrderedAt,
    readying: RunReadying,
    toolsOnMarks: readonly Tool[],
    plannedMemories: readonly PlannedMemorySet[],
  ): Promise<Ordered | null> {
    const station = line.stationAt(at.stationId) ?? null;
    const teamSkills = station
      ? await this.teamSkills.readyAt(line, station)
      : [];
    const catalog = station ? await this.catalog.enabledAt(station) : null;
    const memoryFiles = station
      ? await this.memories.standingAt(
          {
            teamId: line.teamId,
            workspaceId: line.workspaceId,
            lineId: line.id.value,
            stationId: station.id.value,
          },
          plannedMemories,
        )
      : [];
    const ready = [...teamSkills, ...(catalog?.skills ?? [])];
    const profiles = await this.profilesAt(line, station);
    const order = orderAt({
      at,
      line,
      harnesses: this.harnesses.current(),
      ready: ready.map((each) => ReadySkillMapper.toReady(each)),
      profiles,
      denied:
        station && catalog ? readying.denied(station, catalog.denied) : [],
      toolsOnMarks,
      boundSecrets: await this.boundSecrets(
        line,
        profiles.map((each) => readying.profile(each)),
      ),
      connectedToGitHub:
        at.checkouts.length === 0 ||
        (await this.connections.isConnected(line.workspaceId)),
    });

    if (!order) {
      return null;
    }

    const prepared = this.preparedAs(order, readying);

    if (!prepared) {
      return null;
    }

    const home = this.launch.skillsFor(order.harness);

    if (!home) {
      return null;
    }

    return {
      station,
      order,
      prepared,
      home,
      folders: [
        ...order.enabled.builtInSkills.flatMap((key) => {
          const folder = this.builtInSkills.named(key.value);
          return folder ? [folder] : [];
        }),
        ...order.enabled.teamSkills.flatMap((skill) =>
          ready.filter((each) => each.skill.key === skill.key.value),
        ),
      ],
      catalogTools: catalog?.tools ?? [],
      memoryFiles,
    };
  }

  async profilesAt(
    line: LineMap,
    station: Station | null,
  ): Promise<readonly ReadyProfile[]> {
    const shape = station?.profile
      ? await this.profiles.named(line.teamId, station.profile.value)
      : null;

    return shape
      ? [ReadyProfileMapper.toReady(this.launch.readyProfile(shape))]
      : [];
  }

  private async boundSecrets(
    line: LineMap,
    profiles: readonly ReadyProfile[],
  ): Promise<readonly BoundSecret[]> {
    return (
      await this.bound.boundIn(
        line.workspaceId.value,
        profiles
          .flatMap((each) => [
            ...each.injectedSecrets,
            ...each.sandboxEnv.map(({ secret }) => secret),
          ])
          .map((each) => each.value),
      )
    ).map((each) => BoundSecretMapper.toBound(each));
  }

  prepared(runLaunch: RunLaunch): PreparedHarness | null {
    return this.preparedAs(runLaunch, RunReadying.asATaskRun);
  }

  private preparedAs(
    runLaunch: RunLaunch,
    readying: RunReadying,
  ): PreparedHarness | null {
    const profile = runLaunch.enabled.profile;

    return this.launch.preparedFor(runLaunch.harness, {
      model: runLaunch.model,
      effort: runLaunch.effort,
      profile: profile && readying.profile(profile),
    });
  }

  configuredAs(
    { station, order, folders, memoryFiles }: Ordered,
    line: LineMap,
  ): StationConfig | null {
    return station
      ? stationConfigOf(
          { station, line, order, folders, memoryFiles },
          (text) => this.hash.sha256(text),
        )
      : null;
  }

  equipped(ordered: Ordered, described: readonly DeclaredTool[]): Ordered {
    const added = skillsForTools(described).flatMap((key) => {
      const folder = ordered.folders.some(
        (each) => each.skill.key === key.value,
      )
        ? null
        : this.builtInSkills.named(key.value);
      return folder ? [folder] : [];
    });

    return added.length > 0
      ? { ...ordered, folders: [...ordered.folders, ...added] }
      : ordered;
  }

  laid(
    ordered: Ordered,
    input: Pick<
      Laid,
      'briefing' | 'drivenByAPerson' | 'naming' | 'attachments'
    >,
  ): RunSpecShape {
    return laidOut(ordered, {
      ...input,
      skillHomes: this.launch.skillHomes(),
      settingFiles: this.launch.settingFiles(),
    });
  }
}
