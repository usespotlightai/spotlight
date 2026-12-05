import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { checkoutPathOf } from '@runs/application/contracts/run-spec.contract';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { Release } from '@shared-kernel/domain/value-objects/release.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunSpecPartsMapper } from '@work/application/mappers/run-spec-parts.mapper';
import { toolManifestOf } from '@work/application/mappers/tool-manifest.mapper';
import type { ControlPlaneReleasePort } from '@work/application/ports/control-plane-release.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { SavepointPort } from '@work/application/ports/savepoint.port';
import {
  type BriefedMemory,
  type MemoryFolder,
  NOTHING_REMEMBERED,
  type TeamMemoriesPort,
} from '@work/application/ports/team-memories.port';
import type { TraceParentPort } from '@work/application/ports/trace-parent.port';
import { Attached } from '@work/application/rendering/attached';
import { ChatBriefing } from '@work/application/rendering/chat-briefing';
import type {
  ChatToolExtensions,
  OfferedChatTool,
} from '@work/application/services/chat-tool-extensions.service';
import {
  type OrderedRun,
  runOrderOf,
} from '@work/application/services/ordered-run';
import { chatWords } from '@work/application/services/remembering-words';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  chatPlacement,
  chatSetupOf,
  chatWorksOnNoLine,
} from '@work/domain/services/chat-placement';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import { builtInToolsForChat } from '@work/domain/value-objects/built-in-tools';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { RunPriority } from '@work/domain/value-objects/run-priority.vo';

export interface ChatDispatching {
  takenUp(chat: Chat): Promise<Chat>;
}

export class DispatchChat implements ChatDispatching {
  constructor(
    private readonly ids: IdGeneratorPort,
    private readonly launch: HarnessLaunchPort,
    private readonly tracing: TraceParentPort,
    private readonly teams: TeamDirectoryPort,
    private readonly lines: LineMapsPort,
    private readonly stores: WorkingCopyStoresPort,
    private readonly clock: ClockPort,
    private readonly memories: TeamMemoriesPort,
    private readonly logger: LoggerPort,
    private readonly savepoint: SavepointPort,
    private readonly spotlightUrl: string,
    private readonly controlPlane: ControlPlaneReleasePort,
    private readonly extensions: ChatToolExtensions,
  ) {}

  async takenUp(chat: Chat): Promise<Chat> {
    const command = this.launch.commandFor(chat.harness, {
      model: chat.model,
      effort: chat.effort,
    });

    return command
      ? chat.assignRun(RunId.of(this.ids.generate()), this.clock.now())
      : chat;
  }

  async ordered(
    chat: Chat,
    runId: RunId,
    handed: readonly MessagePosition[],
  ): Promise<OrderedRun | null> {
    const command = this.launch.commandFor(chat.harness, {
      model: chat.model,
      effort: chat.effort,
    });

    if (!command) {
      this.notDispatched(chat, runId, 'harness-has-no-command');
      return null;
    }

    const resume = chat.resume();
    const id = runId;
    const lines =
      chat.repositories.length > 0 ? await this.lines.ofTeam(chat.teamId) : [];
    const placement = chatPlacement(
      chat.repositories,
      lines,
      await this.stores.ofWorkspace(chat.workspaceId),
    );

    if (!placement) {
      this.notDispatched(chat, runId, 'no-placement');
      return null;
    }

    const memories = await this.savepoint
      .inSavepoint(() =>
        this.memories.forBriefing({
          teamId: chat.teamId,
          lineId: null,
          stationId: null,
          repositories: chat.repositories,
          about: chatWords(chat),
          touched: async () => [],
        }),
      )
      .catch((error: unknown) => {
        this.logger.warn(
          { err: error, chatId: chat.id.value },
          'Briefing the chat without what the team remembers, which could not be read',
        );
        return NOTHING_REMEMBERED;
      });
    const offered = await this.extensions.offeredTo(chat);
    const briefing = await this.briefed(
      chat,
      memories.briefed,
      memories.folder,
      offered,
    );
    const followUp = resume.session
      ? ChatBriefing.followUp(chat, handed)
      : null;

    const order = runOrderOf({
      id,
      workspaceId: chat.workspaceId,
      harness: chat.harness,
      priority: RunPriority.chat,
      requester: WorkRequesters.chat(chat.id, chat.teamId),
      policy: WorkRequesters.chatPolicy,
      workingCopy: WorkRequesters.chatWorkingCopy(chat.id),
      apiGrant: chat.setup
        ? {
            actingFor: chat.startedBy.value,
            scopes: [...Chat.RUN_API_GRANT.scopes],
            lifetimeMs: Chat.RUN_API_GRANT.lifetimeMs,
          }
        : null,
      tags: {},
      line: null,
      placement,
      storeFollows: chatWorksOnNoLine(chat.repositories, lines)
        ? 'workspace'
        : null,
      refusals: [],
      spec: {
        checkouts: chat.repositories.map((repository) => {
          const setup = chatSetupOf(repository, lines);

          return RunSpecPartsMapper.proxiedCheckout({
            path: checkoutPathOf(repository),
            branch: null,
            ref: null,
            diffOf: null,
            setup,
          });
        }),
        command: RunSpecPartsMapper.traced(
          command,
          this.tracing.forChat(chat.id, id),
        ),
        briefing,
        handover: { options: [], noteLimit: 0 },
        resume: RunSpecPartsMapper.resume(resume, followUp),
        manifest: [
          ...builtInToolsForChat({ settingUp: chat.setup !== null }).map(
            (each) => each.declared,
          ),
          ...offered.map((each) => each.declared),
        ].map(toolManifestOf),
        attachments: Attached.shapes(chat.sharedAttachments),
        ...(chat.setup ? { spotlightApi: true } : {}),
      },
    });

    return {
      order,
      briefedTask: null,
      briefedMemories: BriefedMemories.of({
        briefed: memories.briefed,
        omitted: memories.omitted,
      }),
      configuredAs: null,
      repositories: [],
      toolsOnMarks: [],
    };
  }

  private async briefed(
    chat: Chat,
    memories: readonly BriefedMemory[],
    memoryFolder: MemoryFolder | null,
    offered: readonly OfferedChatTool[],
  ): Promise<string> {
    const team = await this.teams.find(chat.teamId);
    const lines = await this.lines.ofTeam(chat.teamId);

    return ChatBriefing.brief({
      chat,
      team: team?.name ?? null,
      lines,
      memories,
      memoryFolder,
      spotlightUrl: this.spotlightUrl,
      release: Release.published(this.controlPlane.release),
      extensions: offered.flatMap((each) => each.briefing ?? []),
    });
  }

  private notDispatched(chat: Chat, runId: RunId, reason: string): void {
    this.logger.info(
      {
        teamId: chat.teamId.value,
        chatId: chat.id.value,
        runId: runId.value,
        reason,
      },
      'Did not dispatch a chat run',
    );
  }
}
