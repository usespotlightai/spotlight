import {
  aNamedHost,
  minutesAfter,
} from '@runners/domain/services/host-outages.fake-spec';
import { UnstartableImages } from '@runners/domain/services/unstartable-images';
import type { ReportedImage } from '@runners/domain/value-objects/host-image.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { describe, expect, it } from 'vitest';

const LOCAL = 'spotlight-runner:local';
const SHARED = 'ghcr.io/acme/runner:main';

const serving = (image: string, isDefault = false): ReportedImage => ({
  image,
  isDefault,
  harnesses: [{ id: 'claude-code', models: [] }],
});

const missing = (image: string, isDefault = false): ReportedImage => ({
  image,
  isDefault,
  harnesses: [],
  unavailableReason: 'Image can’t be pulled. Error: not found',
});

describe('UnstartableImages.of', () => {
  it('names the images and the default image that no online host can start (R11-P2-54)', () => {
    expect(
      UnstartableImages.of(
        [aNamedHost('dev-host', { images: [missing(LOCAL, true)] })],
        minutesAfter(1),
      ),
    ).toEqual({
      images: [RunnerImage.of(LOCAL)],
      byDefault: RunnerImage.of(LOCAL),
    });
  });

  it('names no image that one online host can start, and no default image while one host starts its own', () => {
    expect(
      UnstartableImages.of(
        [
          aNamedHost('dev-host', {
            images: [missing(LOCAL, true), missing(SHARED)],
          }),
          aNamedHost('ci-host', {
            images: [serving(SHARED, true), missing(LOCAL)],
          }),
        ],
        minutesAfter(1),
      ),
    ).toEqual({ images: [RunnerImage.of(LOCAL)], byDefault: null });
  });

  it('names nothing for an online host that reports no images', () => {
    expect(
      UnstartableImages.of(
        [aNamedHost('dev-host', { images: [] })],
        minutesAfter(1),
      ),
    ).toEqual({ images: [], byDefault: null });
  });

  it('names the default image of the first online host when none of them can start its own, and none while one can', () => {
    const other = 'ghcr.io/acme/runner:other';

    expect(
      UnstartableImages.of(
        [
          aNamedHost('dev-host', { images: [missing(LOCAL, true)] }),
          aNamedHost('ci-host', { images: [missing(other, true)] }),
        ],
        minutesAfter(1),
      ),
    ).toEqual({
      images: [RunnerImage.of(LOCAL), RunnerImage.of(other)],
      byDefault: RunnerImage.of(LOCAL),
    });
    expect(
      UnstartableImages.of(
        [
          aNamedHost('dev-host', { images: [missing(LOCAL, true)] }),
          aNamedHost('ci-host', { images: [serving(other, true)] }),
        ],
        minutesAfter(1),
      ),
    ).toEqual({ images: [RunnerImage.of(LOCAL)], byDefault: null });
  });

  it('names nothing when no host is online, as Spotlight can’t tell what a host could start', () => {
    expect(
      UnstartableImages.of(
        [aNamedHost('dev-host', { images: [missing(LOCAL, true)] })],
        minutesAfter(30),
      ),
    ).toEqual({ images: [], byDefault: null });
    expect(UnstartableImages.of([], minutesAfter(1))).toEqual({
      images: [],
      byDefault: null,
    });
  });
});
