import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { checkoutPathOf } from '@runs/application/contracts/run-spec.contract';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunSpecPartsMapper } from '@work/application/mappers/run-spec-parts.mapper';
import { toolManifestOf } from '@work/application/mappers/tool-manifest.mapper';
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
import { IntegrationToolsBriefing } from '@work/application/rendering/integration-tools-briefing';
import { RenewalBriefing } from '@work/application/rendering/renewal-briefing';
import type {
  ChatToolExtensions,
  OfferedChatTool,
} from '@work/application/services/chat-tool-extensions.service';
import type { NamedAgents } from '@work/application/services/named-agents.service';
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
  linesPlacingChat,
} from '@work/domain/services/chat-placement';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import { builtInToolsForChat } from '@work/domain/value-objects/built-in-tools';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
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
    private readonly extensions: ChatToolExtensions,
    private readonly agents: NamedAgents,
  ) {}

  async takenUp(chat: Chat): Promise<Chat> {
    const setup = await this.agents.setupFor(chat);
    const command = setup && this.launch.commandFor(setup.harness, setup);

    if (!command) {
      return chat;
    }

    const due = chat.renewalDue(setup.harness, this.clock.now());

    // A session that is only quiet still answers. Renewing it then would make the person wait.
    return due !== null && due !== 'quiet' && this.canSummarize(chat)
      ? chat.summarize(RunId.of(this.ids.generate()), due)
      : chat.assignRun(RunId.of(this.ids.generate()), this.clock.now(), setup);
  }

  async renewedUnlessQuiet(chat: Chat): Promise<Chat> {
    return this.renewed(chat, false);
  }

  // Renews the session of an idle chat, where one is due.
  async renewed(chat: Chat, quietToo = true): Promise<Chat> {
    // Nobody goes on in the thread of a question, unless a person writes there. A summary would cost a run for nothing.
    if (chat.scope.standsInForMain) {
      return chat;
    }

    const setup = await this.agents.setupFor(chat);
    const due = setup && chat.renewalDue(setup.harness, this.clock.now());

    return due && (quietToo || due !== 'quiet') && this.canSummarize(chat)
      ? chat.summarize(RunId.of(this.ids.generate()), due)
      : chat;
  }

  private canSummarize(chat: Chat): boolean {
    return (
      chat.harness !== null &&
      this.launch.commandFor(chat.harness, {
        model: chat.model,
        effort: chat.effort,
      }) !== null
    );
  }

  async ordered(
    chat: Chat,
    runId: RunId,
    handed: readonly MessagePosition[],
  ): Promise<OrderedRun | null> {
    const { harness } = chat;
    const command =
      harness &&
      this.launch.commandFor(harness, {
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
    const tools = (await this.agents.toolsFor(chat)).filter((each) =>
      chat.offers(each),
    );
    const briefing = await this.briefed(
      chat,
      memories.briefed,
      memories.folder,
      offered,
      tools,
    );
    const followUp = !resume.session
      ? null
      : chat.purpose === 'summarizing'
        ? RenewalBriefing.request
        : ChatBriefing.followUp(
            chat,
            handed,
            await this.agents.peopleIn(chat, chat.messagesAt(handed)),
          );

    const placing = linesPlacingChat(chat.repositories, lines);

    const order = runOrderOf({
      id,
      workspaceId: chat.workspaceId,
      harness,
      priority: RunPriority.forChat(chat),
      requester: WorkRequesters.chat(chat.id, chat.teamId),
      policy: WorkRequesters.chatPolicy,
      workingCopy: WorkRequesters.chatWorkingCopy(chat.id, chat.scope),
      tags: {},
      line: null,
      placement,
      storeFollows: chatWorksOnNoLine(chat.repositories, lines)
        ? 'workspace'
        : null,
      refusals: [],
      spec: {
        checkouts: chat.repositories.map((repository) => {
          const setup = chatSetupOf(repository, placing);

          return RunSpecPartsMapper.proxiedCheckout({
            repository,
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
          ...builtInToolsForChat().map((each) => each.declared),
          ...offered.map((each) => each.declared),
          ...tools,
        ]
          .filter((each) => chat.offers(each))
          .map(toolManifestOf),
        attachments: Attached.shapes(chat.sharedAttachments),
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
    tools: readonly DeclaredTool[],
  ): Promise<string> {
    const team = await this.teams.find(chat.teamId);
    const lines = await this.lines.ofTeam(chat.teamId);

    return ChatBriefing.brief({
      chat,
      agent: await this.agents.briefed(chat),
      startedFrom: await this.agents.startOf(chat),
      people: await this.agents.peopleIn(chat),
      team: team?.name ?? null,
      lines,
      memories,
      memoryFolder,
      extensions: [
        ...offered.flatMap((each) => each.briefing ?? []),
        IntegrationToolsBriefing.section('Your team gave you', tools) ?? [],
      ].flat(),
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
