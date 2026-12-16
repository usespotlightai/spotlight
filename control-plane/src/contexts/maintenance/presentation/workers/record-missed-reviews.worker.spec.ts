import type { RecordMissedReviews } from "@maintenance/application/services/record-missed-reviews.service";
import { RecordMissedReviewsWorker } from "@maintenance/presentation/workers/record-missed-reviews.worker";
import type { Leadership } from "@platform/redis/leadership";
import type { LoggerPort } from "@shared-kernel/application/ports/logger.port";
import { partial } from "@shared-kernel/domain/partial.fake-spec";
import { describe, expect, it, vi } from "vitest";

const workerWith = (leads: boolean) => {
  const recordMissed = vi.fn(async () => ({ recorded: 0, failed: 0 }));
  const logger = partial<LoggerPort>({ error: vi.fn() });
  const worker = new RecordMissedReviewsWorker(
    partial<RecordMissedReviews>({ recordMissed }),
    partial<Leadership>({ held: () => leads }),
    logger,
  );

  return { worker, recordMissed, logger };
};

const ticks = async (
  worker: RecordMissedReviewsWorker,
  count: number,
): Promise<void> => {
  for (let at = 0; at < count; at += 1) {
    await worker.tick();
  }
};

describe("RecordMissedReviewsWorker", () => {
  it("records only on the instance that leads, and once a pass fails nothing", async () => {
    const leader = workerWith(true);
    const follower = workerWith(false);

    await ticks(leader.worker, 3);
    await ticks(follower.worker, 3);

    expect(leader.recordMissed).toHaveBeenCalledTimes(1);
    expect(follower.recordMissed).not.toHaveBeenCalled();
  });

  it("waits twice as long after each pass that leaves a review unrecorded", async () => {
    const { worker, recordMissed } = workerWith(true);
    recordMissed.mockResolvedValue({ recorded: 0, failed: 1 });

    // Passes on ticks 1, 3 and 7, and the next on 15: two, four, then eight minutes apart.
    await ticks(worker, 14);

    expect(recordMissed).toHaveBeenCalledTimes(3);

    await worker.tick();

    expect(recordMissed).toHaveBeenCalledTimes(4);
  });

  it("waits after a pass that throws, then stops once one fails nothing", async () => {
    const { worker, recordMissed, logger } = workerWith(true);
    recordMissed.mockRejectedValueOnce(
      new Error("The database did not answer"),
    );

    await ticks(worker, 5);

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(recordMissed).toHaveBeenCalledTimes(2);
  });
});
