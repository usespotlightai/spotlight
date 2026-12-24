import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';

export const StartableImages = {
  // The images that an online host of a pull pool or a trust can start.
  of(hosts: readonly RunnerHost[], now: Date): readonly RunnerImage[] {
    return hosts
      .filter((host) => host.isOnlineAt(now))
      .flatMap((host) =>
        host.report.images
          .filter((each) => each.isSupported)
          .map((each) => each.image),
      )
      .filter(
        (image, at, all) => all.findIndex((each) => each.equals(image)) === at,
      );
  },
};
