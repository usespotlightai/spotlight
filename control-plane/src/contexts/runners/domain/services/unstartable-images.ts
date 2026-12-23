import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';

export const UnstartableImages = {
  // The images that the online hosts of a pull pool or a trust report but none of them can start, as when an image can't be pulled or SPOTLIGHT_RUNNER_IMAGE doesn't allow it (R11-P2-54). With no host online, Spotlight can't tell which image a host could start, so it names none.
  of(hosts: readonly RunnerHost[], now: Date): readonly RunnerImage[] {
    const online = hosts.filter((host) => host.isOnlineAt(now));

    return online
      .flatMap((host) => host.report.images.map((each) => each.image))
      .filter(
        (image, at, all) => all.findIndex((each) => each.equals(image)) === at,
      )
      .filter((image) => !online.some((host) => host.supportedImage(image)));
  },
};
