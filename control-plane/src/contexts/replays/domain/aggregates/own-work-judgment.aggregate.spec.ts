import {
  OwnWorkJudgment,
  owesOwnWork,
  ownWorkReadOf,
  ownWorkToAsk,
} from "@replays/domain/aggregates/own-work-judgment.aggregate";
import { NOW, STATION } from "@replays/domain/replays.fake-spec";
import { AcceptedReference } from "@replays/domain/value-objects/accepted-reference.vo";
import { ChangeChecks } from "@replays/domain/value-objects/change-checks.vo";
import { EntryJudging } from "@replays/domain/value-objects/entry-judging.vo";
import { JudgeVerdict } from "@replays/domain/value-objects/judge-verdict.vo";
import { ModelSpent } from "@replays/domain/value-objects/model-spent.vo";
import { ReplayId } from "@replays/domain/value-objects/replay-id.vo";
import { InconsistentStateError } from "@shared-kernel/domain/exceptions/inconsistent-state.error";
import { RunId } from "@shared-kernel/domain/value-objects/run-id.vo";
import { TaskId } from "@shared-kernel/domain/value-objects/task-id.vo";
import { describe, expect, it } from "vitest";

const verdictOf = (passes: boolean) =>
  JudgeVerdict.of({
    reference: passes,
    claimResults: [],
    claims: [],
    passThreshold: 1,
    model: "judge/model",
    reasons: [],
    guidance: null,
  });

const requested = (
  original = "sent_back",
  reference: string | null = "accepted",
  at = NOW,
  checks: ChangeChecks | null = null,
) =>
  OwnWorkJudgment.requested({
    replayId: ReplayId.of("replay_1"),
    workspaceId: STATION.workspaceId,
    original: RunId.of(original),
    taskId: TaskId.of("task_1"),
    reference:
      reference === null
        ? null
        : AcceptedReference.of({ run: RunId.of(reference), stacks: [] }),
    checks,
    at,
  });

describe("OwnWorkJudgment (R11-P3-18)", () => {
  it("waits on the judge’s verdict on the work a first run people sent back handed over, then reads it as a success when the judge passes it", () => {
    const asked = requested();

    expect(asked.isPending).toBe(true);
    expect(asked.pullEvents()).toEqual([]);
    expect(asked.scoredAt(4)).toMatchObject({ concluded: false });

    const failed = asked.judged(verdictOf(false));

    expect(failed.scoredAt(4)).toMatchObject({
      position: 4,
      original: RunId.of("sent_back"),
      hasEnded: true,
      concluded: true,
      succeeded: false,
    });
    expect(failed.pullEvents().map((each) => each.kind)).toEqual([
      "own-work.judged",
    ]);
    expect(asked.judged(verdictOf(true)).scoredAt(0).succeeded).toBe(true);
  });

  it("reads the station check with the verdict, as a replay is read: a failed check fails a passed work, one that never ran leaves it unscored (R11-P3-50)", () => {
    const stack = (state: "passed" | "failed" | "not-generated" | "checking") =>
      ChangeChecks.of([
        {
          repository: "repo",
          state,
          skip: null,
          failedAt: state === "failed" ? ["the whole change"] : [],
          spent: ModelSpent.none(),
        },
      ]);
    const scored = (checks: ChangeChecks | null, passes: boolean) =>
      requested("sent_back", "accepted", NOW, checks)
        .judged(verdictOf(passes))
        .scoredAt(0);

    expect(scored(stack("failed"), true)).toMatchObject({
      concluded: true,
      succeeded: false,
    });
    expect(
      scored(stack("failed"), true).reasons.map((each) => each.code),
    ).toContain("check-failed");
    expect(scored(stack("not-generated"), true)).toMatchObject({
      concluded: true,
      succeeded: null,
    });
    expect(
      scored(stack("not-generated"), true).reasons.map((each) => each.code),
    ).toContain("change-not-generated");
    expect(scored(stack("not-generated"), false).succeeded).toBe(false);
    expect(scored(stack("passed"), true).succeeded).toBe(true);
    expect(scored(stack("passed"), false).succeeded).toBe(false);
    expect(scored(ChangeChecks.of([]), true).succeeded).toBe(true);
    expect(scored(stack("checking"), true)).toMatchObject({
      concluded: false,
      succeeded: null,
    });
    expect(scored(null, true).succeeded).toBe(true);
  });

  it("reads a check that ended after the verdict came back, and asks its calibration to read the work again (R11-P3-50)", () => {
    const stack = (state: "failed" | "checking") =>
      ChangeChecks.of([
        {
          repository: "repo",
          state,
          skip: null,
          failedAt: state === "failed" ? ["the whole change"] : [],
          spent: ModelSpent.none(),
        },
      ]);
    const judged = requested(
      "sent_back",
      "accepted",
      NOW,
      stack("checking"),
    ).judged(verdictOf(true), stack("checking"));

    judged.pullEvents();
    const rechecked = judged.rechecked(stack("failed"));

    expect(rechecked.scoredAt(0)).toMatchObject({
      concluded: true,
      succeeded: false,
    });
    expect(rechecked.pullEvents().map((each) => each.kind)).toEqual([
      "own-work.rechecked",
    ]);
    expect(rechecked.rechecked(stack("failed"))).toBe(rechecked);
    expect(rechecked.rechecked(stack("checking"))).toBe(rechecked);
  });

  it("keeps a check it read as ended when a later verdict brings an older read of it still running (R11-P3-50)", () => {
    const failed = ChangeChecks.of([
      {
        repository: "repo",
        state: "failed",
        skip: null,
        failedAt: ["the whole change"],
        spent: ModelSpent.none(),
      },
    ]);
    const asked = requested("sent_back", "accepted", NOW, null).rechecked(
      failed,
    );

    expect(asked.pullEvents()).toEqual([]);
    expect(
      asked.judged(verdictOf(true), ChangeChecks.checking()).checks?.state,
    ).toBe("failed");
  });

  it("cannot be judged without an accepted change to compare with, or when the accepted change is the work itself", () => {
    for (const judgment of [
      requested("sent_back", null),
      requested("sent_back", "sent_back"),
    ]) {
      expect(judgment.isPending).toBe(false);
      expect(judgment.reference).toBeNull();
      expect(judgment.verdict).toBeNull();
      expect(judgment.pullEvents().map((each) => each.kind)).toEqual([
        "own-work.judged",
      ]);
    }
  });

  it("keeps the first answer, and stops waiting when a later calibration asks about the same work", () => {
    const judged = requested().judged(verdictOf(false));

    expect(judged.judged(verdictOf(true))).toBe(judged);
    expect(requested().superseded()).toMatchObject({
      isPending: false,
      verdict: null,
    });
  });

  it("never waits on a judging with nothing to compare the work with", () => {
    expect(() =>
      OwnWorkJudgment.rehydrate({
        replayId: ReplayId.of("replay_1"),
        workspaceId: STATION.workspaceId,
        original: RunId.of("sent_back"),
        taskId: TaskId.of("task_1"),
        reference: null,
        checks: null,
        judging: EntryJudging.requested(),
        requestedAt: NOW,
        version: 0,
      }),
    ).toThrow(InconsistentStateError);
  });

  it("reads the judged work at positions after the replay’s entries, in the order it was asked, leaving out what the judge did not answer", () => {
    const later = new Date(NOW.getTime() + 1000);
    const { runs, verdictAt } = ownWorkReadOf(
      [
        requested("b", "accepted", later).judged(verdictOf(true)),
        requested("c"),
        requested("a").judged(verdictOf(false)),
        requested("d", null),
      ],
      [{ position: 9 }, { position: 4 }],
    );

    expect(runs.map((each) => [each.position, each.original.value])).toEqual([
      [10, "a"],
      [11, "b"],
    ]);
    expect(verdictAt(11)?.passes).toBe(true);
    expect(verdictAt(12)).toBeNull();
  });

  it("reads a work the pooled readings each asked about once, on its newest verdict (DDD audit)", () => {
    const later = new Date(NOW.getTime() + 1000);
    const { runs } = ownWorkReadOf(
      [
        requested("a", "accepted", later).judged(verdictOf(false)),
        requested("a").judged(verdictOf(true)),
        requested("a", "accepted", new Date(NOW.getTime() + 2000)),
      ],
      [],
    );

    expect(runs.map((each) => [each.original.value, each.succeeded])).toEqual([
      ["a", false],
    ]);
  });

  it("owes verdicts while the judge has not answered every work asked about", () => {
    expect(
      owesOwnWork([requested("a").judged(verdictOf(true)), requested("b")]),
    ).toBe(true);
    expect(
      owesOwnWork([
        requested("a").judged(verdictOf(true)),
        requested("b", null),
      ]),
    ).toBe(false);
    expect(owesOwnWork([])).toBe(false);
  });

  it("asks about each first run people sent back that the replay runs, once, with its task", () => {
    const entry = (original: string) => ({
      original: RunId.of(original),
      taskId: TaskId.of(`task_${original}`),
    });

    expect(
      ownWorkToAsk(
        ["a", "b", "c", "d"].map((each) => RunId.of(each)),
        [entry("a"), entry("a"), entry("b"), entry("d")],
        new Set(["a", "b", "c"]),
        [requested("b")],
      ).map((each) => [each.original.value, each.taskId.value]),
    ).toEqual([["a", "task_a"]]);
  });
});
