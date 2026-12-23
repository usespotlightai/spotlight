import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';

// The images that the online hosts of a pull pool or a trust report but none of them can start, as when an image can't be pulled or SPOTLIGHT_RUNNER_IMAGE doesn't allow it (R11-P2-54).
export interface UnstartableImages {
  readonly images: readonly RunnerImage[];
  // Set when no online host can start its default image: the default image of the first of them.
  readonly byDefault: RunnerImage | null;
  // Set when each online host reports an image it can start, but none as its default, so no host takes work that names no image.
  readonly lacksDefault: boolean;
}

export const UnstartableImages = {
  // With no host online, Spotlight can't tell which image a host could start, so it names none.
  of(hosts: readonly RunnerHost[], now: Date): UnstartableImages {
    const online = hosts.filter((host) => host.isOnlineAt(now));
    const reported = online
      .flatMap((host) => host.report.images.map((each) => each.image))
      .filter(
        (image, at, all) => all.findIndex((each) => each.equals(image)) === at,
      );
    const defaults = online.map((host) =>
      host.report.images.find((each) => each.isDefault),
    );
    const startsDefault = defaults.some((each) => each?.isSupported ?? false);

    return {
      images: reported.filter(
        (image) => !online.some((host) => host.supportedImage(image)),
      ),
      byDefault: startsDefault
        ? null
        : (defaults.find((each) => each !== undefined)?.image ?? null),
      // A host looks at its default image first after it starts, so a host that reports no image it can start may still be getting its default.
      lacksDefault:
        online.length > 0 &&
        online.every(
          ({ report }) =>
            report.images.some((each) => each.isSupported) &&
            !report.images.some((each) => each.isDefault),
        ),
    };
  },
};
