import type { ImageRoomAtWork } from '@runners/application/ports/runner-pools.port';
import {
  type HoldAnswer,
  ProvisionHold,
} from '@runners/domain/value-objects/provision-hold.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';

interface UnreadyImage {
  readonly poolId: string;
  readonly image: RunnerImage | null;
  readonly hold: ProvisionHold;
}

const keyOf = (poolId: string, image: RunnerImage | null): string =>
  JSON.stringify([poolId, image?.value ?? null]);

// The images that a push pool said it is not ready to start, and until when Spotlight asks it for none. A null image is the work that names none. Kept in memory, as FullPools is: after a restart, or on another instance, an unready image costs a few more calls.
export class UnreadyImages {
  readonly #unready = new Map<string, UnreadyImage>();

  // The images for which one piece of work asks now, after a hold.
  readonly #asking = new Set<string>();

  noteNotReady(
    poolId: string,
    image: RunnerImage | null,
    answer: HoldAnswer,
  ): void {
    this.forgetOver(answer.answeredAt);

    const key = keyOf(poolId, image);

    this.#unready.set(key, {
      poolId,
      image,
      hold:
        this.#unready.get(key)?.hold.after(answer) ??
        ProvisionHold.first(answer),
    });
  }

  noteAccepted(
    poolId: string,
    image: RunnerImage | null,
    calledAt: Date,
  ): void {
    const key = keyOf(poolId, image);

    if (this.#unready.get(key)?.hold.isOverOnceAccepted(calledAt)) {
      this.#unready.delete(key);
    }
  }

  // Lets a piece of work ask the pool for the image, and returns what to call once the pool answered. Null while the image is held, or while another piece of work asks after its hold.
  ask(
    poolId: string,
    image: RunnerImage | null,
    now: Date,
  ): (() => void) | null {
    const key = keyOf(poolId, image);
    const room = this.#unready.get(key)?.hold.roomAt(now) ?? null;

    if (room === null) {
      return () => {};
    }

    if (room === 0 || this.#asking.has(key)) {
      return null;
    }

    this.#asking.add(key);

    return () => {
      this.#asking.delete(key);
    };
  }

  roomsIn(poolId: string, now: Date): readonly ImageRoomAtWork[] {
    return [...this.#unready.values()].flatMap((each) => {
      const left = each.poolId === poolId ? each.hold.roomAt(now) : null;

      return left === null ? [] : [{ image: each.image, left }];
    });
  }

  private forgetOver(now: Date): void {
    for (const [key, { hold }] of this.#unready) {
      if (hold.roomAt(now) === null) {
        this.#unready.delete(key);
      }
    }
  }
}
