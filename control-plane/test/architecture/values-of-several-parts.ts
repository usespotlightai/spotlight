import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { PendingOwnEdits } from '@change-review/domain/value-objects/pending-own-edits.vo';
import { SpecOperation } from '@integrations/domain/value-objects/spec-operation.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { HarnessSession } from '@runs/domain/value-objects/harness-session.vo';
import {
  BriefingSection,
  HookBriefing,
} from '@runs/domain/value-objects/run-briefing.vo';
import { RunFailure } from '@runs/domain/value-objects/run-failure.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunTurn } from '@runs/domain/value-objects/run-turn.vo';
import { StartingPoint } from '@runs/domain/value-objects/starting-point.vo';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ApprovalIntent } from '@work/domain/value-objects/approval-intent.vo';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { Approval } from '@work/domain/value-objects/approval.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { HarnessPermission } from '@work/domain/value-objects/harness-permission.vo';
import {
  byAPerson,
  byTheLine,
  NoteMove,
} from '@work/domain/value-objects/note-move.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';
import { PullRequestOpeningHold } from '@work/domain/value-objects/pull-request-opening-hold.vo';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { PushAnswer } from '@work/domain/value-objects/push-answer.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { Resumption } from '@work/domain/value-objects/resumption.vo';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';
import { TargetStation } from '@work/domain/value-objects/target-station.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

const ID = '123e4567-e89b-42d3-a456-426614174000';
const COMMIT = 'a1b2c3d4e5'.repeat(4);
const AT = new Date('2026-01-02T03:04:05.000Z');
const STATION = StationId.of(ID);
const TOOL = 'linear.comment';

/** What a value kept of a text, and how to read that back. */
export interface Kept {
  readonly kept: string;
  readonly read: () => string;
}

const kept = <T>(
  made: T,
  partsOf: (one: T) => unknown,
  read: (one: T) => T,
): Kept => ({
  kept: JSON.stringify(partsOf(made)),
  read: () => JSON.stringify(partsOf(read(made))),
});

const attachment = (raw: string): Attachment =>
  Attachment.of({ id: 'file_1', name: raw, contentType: raw, size: 1 });

const outsideEvent = (raw: string) => ({
  event: 'github.checks.failed',
  match: { [raw]: raw },
});

const fileParts = (one: Attachment) => ({
  id: one.id.value,
  name: one.name,
  contentType: one.contentType,
  size: one.size,
});

/** The values of a task, a run, a chat and an integration that hold more than one text, each made of the given text wherever it takes one. */
export const OF_SEVERAL_PARTS: Readonly<Record<string, (raw: string) => Kept>> =
  {
    Approval: (raw) =>
      kept(
        Approval.request(
          ApprovalSubject.toolCall(
            ToolCall.of(Tool.of(TOOL), ToolInputs.of({ body: raw })),
          ),
          STATION,
          ApprovalNeeded.of(TOOL, raw),
          ApprovalIntent.from(raw),
        ),
        (one) => [one.because, one.status, one.intent?.value ?? null],
        (one) =>
          Approval.rehydrate({
            subject: one.subject,
            at: one.at,
            because: one.because,
            stage: one.stage,
            intent: one.intent && ApprovalIntent.rehydrate(one.intent.value),
            askedOf: one.askedOf,
          }),
      ),
    Attachment: (raw) =>
      kept(attachment(raw), fileParts, (one) =>
        Attachment.rehydrate(fileParts(one)),
      ),
    BriefedTask: (raw) =>
      kept(
        BriefedTask.of({
          stationId: STATION,
          title: raw,
          description: raw,
          reviewing: Repository.parsed(raw),
          attachments: [attachment(raw)],
          notes: [{ station: raw, body: raw, attachments: [attachment(raw)] }],
          openReviewComments: [
            { at: NotePosition.of(0), place: raw, body: raw },
          ],
          decisions: [
            { kind: raw, title: raw, why: raw, paths: [raw], disputes: [raw] },
          ],
        }),
        (one) => one.parts,
        (one) => BriefedTask.rehydrate(one.parts),
      ),
    ChatScope: (raw) =>
      kept(
        ChatScope.main(AgentId.of(raw)),
        (one) => [one.kind, one.agent?.value ?? null],
        (one) =>
          ChatScope.rehydrate(
            one.kind,
            one.agent && AgentId.of(one.agent.value),
          ),
      ),
    CheckoutHead: (raw) =>
      kept(
        CheckoutHead.of({ path: raw, commit: COMMIT }),
        (one) => one.parts,
        (one) => CheckoutHead.rehydrate(one.parts),
      ),
    HarnessPermission: (raw) =>
      kept(
        HarnessPermission.asked({
          harness: HarnessId.of('claude-code'),
          kind: raw,
          title: raw,
          input: { command: raw },
          tool: null,
        }),
        (one) => [one.harness.value, one.kind, one.title, one.input],
        (one) =>
          HarnessPermission.rehydrate({
            harness: one.harness.value,
            kind: one.kind,
            title: one.title,
            input: one.input,
            tool: one.tool,
          }),
      ),
    HookBriefing: (raw) => {
      const briefing = HookBriefing.of(
        1,
        [
          BriefingSection.of(raw, raw),
          BriefingSection.of(
            'other',
            raw.length > 2 ? raw : raw.repeat(20_000),
          ),
        ],
        [{ hook: raw, because: raw }],
      );
      if (briefing === null) {
        throw new Error('nothing was kept');
      }

      return kept(
        briefing,
        (one) => one.parts,
        (one) => HookBriefing.rehydrate(one.parts),
      );
    },
    NoteMove: (raw) => {
      const partsOf = (one: NoteMove) => ({
        to: one.to.value,
        by: one.by,
        who: one.who?.value ?? null,
        why: one.why,
        happening: one.happening?.value ?? null,
      });
      const happening = /^[a-z]/.test(raw) ? Happening.of(raw) : null;

      return kept(
        [
          NoteMove.to(STATION, byTheLine(raw, happening)),
          NoteMove.to(STATION, byAPerson(null, raw)),
        ],
        (both) => both.map(partsOf),
        (both) => both.map((one) => NoteMove.rehydrate(partsOf(one))),
      );
    },
    PendingOwnEdits: (raw) =>
      kept(
        PendingOwnEdits.none().sending(raw).refused(),
        ({ sent, lastRefused }) => ({ sent, lastRefused }),
        ({ sent, lastRefused }) =>
          PendingOwnEdits.rehydrate({ sent, lastRefused }),
      ),
    PullRequestBeingOpened: (raw) =>
      kept(
        PullRequestBeingOpened.begun({
          id: ID,
          workspaceId: WorkspaceId.of(raw),
          repository: Repository.of('acme/api'),
          branch: Branch.of('fix/queue'),
          since: AT,
        }),
        (one) => [one.id, one.workspaceId.value, one.branch.value, one.since],
        (one) =>
          PullRequestBeingOpened.rehydrate({
            id: one.id,
            workspaceId: WorkspaceId.of(one.workspaceId.value),
            repository: one.repository,
            branch: Branch.of(one.branch.value),
            since: one.since,
          }),
      ),
    PushAnswer: (raw) =>
      kept(
        PushAnswer.given({
          pushed: {
            runId: RunId.of(ID),
            repository: Repository.of('acme/api'),
            update: RefUpdate.of({
              ref: 'refs/heads/fix/queue',
              from: COMMIT,
              to: COMMIT,
            }),
          },
          taskId: TaskId.of(ID),
          denial: raw,
          hooks: raw,
          once: true,
          at: AT,
        }),
        (one) => [one.denial, one.hooks, one.once, one.at],
        (one) => PushAnswer.rehydrate(one),
      ),
    PullRequestOpeningHold: (raw) =>
      kept(
        PullRequestOpeningHold.placed({
          taskId: TaskId.of(ID),
          repository: Repository.of('acme/api'),
          runId: RunId.of(ID),
          stationId: STATION,
          title: PullRequestTitle.of(raw),
          body: raw,
          resetsAt: AT,
          now: AT,
        }),
        (one) => [one.title.value, one.body, one.until, one.tries],
        (one) =>
          PullRequestOpeningHold.rehydrate({
            taskId: one.taskId,
            repository: one.repository,
            runId: one.runId,
            stationId: one.stationId,
            title: PullRequestTitle.of(one.title.value),
            body: one.body,
            until: one.until,
            tries: one.tries,
          }),
      ),
    Resumption: (raw) =>
      kept(
        Resumption.rehydrate({
          next: 'continue',
          station: StationName.of(raw),
          summary: raw,
        }),
        (one) => [one.next, one.station.value, one.summary],
        (one) =>
          Resumption.rehydrate({
            next: one.next,
            station: StationName.of(one.station.value),
            summary: one.summary,
          }),
      ),
    RunOutcome: (raw) =>
      kept(
        RunOutcome.of({ exitCode: ExitCode.of(1), failed: true, detail: raw }),
        (one) => [one.exitCode.value, one.failure?.code, one.detail],
        (one) =>
          RunOutcome.rehydrate({
            exitCode: ExitCode.of(one.exitCode.value),
            failure: one.failure && RunFailure.of(one.failure.code),
            detail: one.detail,
            stopped: one.stopped,
            attempts: one.attempts,
          }),
      ),
    RunTurn: (raw) => {
      const report = (
        next: string,
        note: string,
        suggest: string,
        session: string,
      ) =>
        HandoverReport.of({
          handover: Handover.of({ next, note, suggest }),
          session: HarnessSession.of(session),
        });
      const partsOf = ({ report: { handover, session } }: RunTurn) =>
        [
          handover?.next ?? '',
          handover?.note ?? '',
          handover?.suggest ?? '',
          session?.value ?? '',
        ] as const;

      return kept<RunTurn>(
        RunTurn.pending(report(raw, raw, raw, raw), RunnerId.of(ID), AT),
        partsOf,
        (one) =>
          RunTurn.rehydrate({
            state: one.state,
            report: report(...partsOf(one)),
            reportedBy: one.reportedBy,
            suspendedAt: one.suspendedAt,
          }),
      );
    },
    StartingPoint: (raw) =>
      kept(
        StartingPoint.of({
          archive: null,
          checkouts: [
            CheckoutHead.of({ path: raw, commit: COMMIT }),
            CheckoutHead.of({ path: `${raw}/other`, commit: COMMIT }),
          ],
          attempt: 1,
          at: AT,
        }),
        (one) => one.parts,
        (one) => StartingPoint.rehydrate(one.parts),
      ),
    StationConfig: (raw) =>
      kept(
        StationConfig.of(
          {
            prompt: raw,
            harness: HarnessId.of(raw).value,
            model: raw,
            effort: raw,
            profile: { key: raw, settings: { rules: [raw] } },
            image: raw,
            repositories: [{ name: raw, setup: raw }],
            skills: [{ key: raw, hash: raw }],
            tools: [raw],
            decisions: true,
            memories: true,
            memoryFiles: [{ key: raw, digest: raw }],
          },
          () => 'a'.repeat(64),
        ),
        (one) => [one.parts, one.fingerprint],
        (one) => StationConfig.rehydrate(one.parts, one.fingerprint),
      ),
    TargetStation: (raw) =>
      kept(
        TargetStation.rehydrate({
          teamId: TeamId.of(ID),
          lineId: LineId.of(ID),
          lineKey: LineKey.of('build'),
          lineName: LineName.of(raw),
          stationId: STATION,
          stationKey: StationKey.of('build'),
          stationName: StationName.of(raw),
        }),
        (one) => [one.lineName.value, one.stationName.value],
        (one) =>
          TargetStation.rehydrate({
            teamId: one.teamId,
            lineId: one.lineId,
            lineKey: LineKey.of(one.lineKey.value),
            lineName: LineName.of(one.lineName.value),
            stationId: one.stationId,
            stationKey: StationKey.of(one.stationKey.value),
            stationName: StationName.of(one.stationName.value),
          }),
      ),
    TaskFailure: (raw) =>
      kept(
        TaskFailure.fromHook(raw, raw),
        (one) => [one.source, one.code, one.occurrences],
        (one) =>
          TaskFailure.rehydrate({
            source: one.source,
            code: one.code,
            occurrences: one.occurrences,
          }),
      ),
    ToolCall: (raw) =>
      kept(
        ToolCall.of(Tool.of(TOOL), ToolInputs.of({ body: raw, [raw]: 1 })),
        (one) => one.parts,
        (one) => ToolCall.rehydrate(one.parts),
      ),
    RoutineSchedule: (raw) =>
      kept(
        RoutineSchedule.declared(RoutineTrigger.event(outsideEvent(raw))),
        (one) => one.value,
        (one) => RoutineSchedule.rehydrate(one.value),
      ),
    RoutineTrigger: (raw) =>
      kept(
        RoutineTrigger.event(outsideEvent(raw)),
        (one) => one.value,
        (one) => RoutineTrigger.rehydrate(one.value),
      ),
    SpendingMonth: () =>
      kept(
        SpendingMonth.at(AT),
        (one) => one.value,
        (one) => SpendingMonth.rehydrate(one.value),
      ),
    WakeUpPlace: (raw) =>
      kept(
        WakeUpPlace.privateChat(raw, UserId.of(ID)),
        ({ kind, reference, person }) => ({
          kind,
          reference,
          personId: person?.value ?? null,
        }),
        ({ kind, reference, person }) =>
          WakeUpPlace.rehydrate({
            kind,
            reference,
            personId: person?.value ?? null,
          }),
      ),
    SpecOperation: (raw) =>
      kept(
        SpecOperation.of({
          name: 'get-pet',
          upstream: raw,
          description: raw,
          inputs: [],
          writes: false,
          call: { kind: 'mcp', tool: raw },
        }),
        ({ name, upstream, description, inputs, writes, call }) => ({
          name,
          upstream,
          description,
          inputs,
          writes,
          call,
        }),
        SpecOperation.rehydrate,
      ),
    TokenDestinations: (raw) =>
      kept(
        TokenDestinations.of({
          origins: [`https://a.co/${raw}`, `http://${raw}:8080`].filter(
            (each) => URL.canParse(each),
          ),
          tokenUrl: raw,
        }),
        ({ origins, tokenUrl }) => ({ origins, tokenUrl }),
        TokenDestinations.rehydrate,
      ),
  };
