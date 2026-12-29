import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';

export interface StartableImage {
  readonly image: RunnerImage;
  readonly harnesses: readonly HarnessId[];
}

const once = <Value extends { equals(other: Value): boolean }>(
  all: readonly Value[],
): readonly Value[] =>
  all.filter((one, at) => all.findIndex((each) => each.equals(one)) === at);

export const StartableImages = {
  // The images that an online host of a pull pool or a trust can start, each with the harnesses that such a host has in it.
  of(hosts: readonly RunnerHost[], now: Date): readonly StartableImage[] {
    const supported = hosts
      .filter((host) => host.isOnlineAt(now))
      .flatMap((host) => host.report.images.filter((each) => each.isSupported));

    return once(supported.map((each) => each.image)).map((image) => ({
      image,
      harnesses: once(
        supported
          .filter((each) => each.image.equals(image))
          .flatMap((each) => each.harnessIds),
      ),
    }));
  },
};
