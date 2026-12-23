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
      lacksDefault: false,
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
    ).toEqual({
      images: [RunnerImage.of(LOCAL)],
      byDefault: null,
      lacksDefault: false,
    });
  });

  it('names nothing for an online host that reports no images', () => {
    expect(
      UnstartableImages.of(
        [aNamedHost('dev-host', { images: [] })],
        minutesAfter(1),
      ),
    ).toEqual({ images: [], byDefault: null, lacksDefault: false });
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
      lacksDefault: false,
    });
    expect(
      UnstartableImages.of(
        [
          aNamedHost('dev-host', { images: [missing(LOCAL, true)] }),
          aNamedHost('ci-host', { images: [serving(other, true)] }),
        ],
        minutesAfter(1),
      ),
    ).toEqual({
      images: [RunnerImage.of(LOCAL)],
      byDefault: null,
      lacksDefault: false,
    });
  });

  it('names nothing when no host is online, as Spotlight can’t tell what a host could start', () => {
    expect(
      UnstartableImages.of(
        [aNamedHost('dev-host', { images: [missing(LOCAL, true)] })],
        minutesAfter(30),
      ),
    ).toEqual({ images: [], byDefault: null, lacksDefault: false });
    expect(UnstartableImages.of([], minutesAfter(1))).toEqual({
      images: [],
      byDefault: null,
      lacksDefault: false,
    });
  });

  describe('lacksDefault', () => {
    const lacksDefault = (
      ...images: readonly (readonly ReportedImage[])[]
    ): boolean =>
      UnstartableImages.of(
        images.map((each, at) => aNamedHost(`host-${at}`, { images: each })),
        minutesAfter(1),
      ).lacksDefault;

    it('is set when each online host reports an image it can start, but none as its default', () => {
      expect(lacksDefault([serving(SHARED)])).toBe(true);
      expect(lacksDefault([serving(SHARED), missing(LOCAL)])).toBe(true);
      expect(lacksDefault([serving(SHARED)], [serving(LOCAL)])).toBe(true);
    });

    it('is not set while an online host reports a default image, also one it can’t start', () => {
      expect(lacksDefault([serving(SHARED)], [serving(LOCAL, true)])).toBe(
        false,
      );
      expect(lacksDefault([serving(SHARED), missing(LOCAL, true)])).toBe(false);
    });

    it('is not set while an online host reports no image it can start, as after its start while it gets its default image', () => {
      expect(lacksDefault([])).toBe(false);
      expect(lacksDefault([missing(LOCAL)])).toBe(false);
      expect(lacksDefault([serving(SHARED)], [])).toBe(false);
    });

    it('leaves out a host that is offline', () => {
      const offline = aNamedHost('dev-host', { images: [serving(SHARED)] });
      const online = aNamedHost('ci-host', {
        images: [serving(LOCAL)],
        lastAt: 30,
      });

      expect(
        UnstartableImages.of([offline], minutesAfter(30)).lacksDefault,
      ).toBe(false);
      expect(
        UnstartableImages.of(
          [aNamedHost('old-host', { images: [serving(SHARED, true)] }), online],
          minutesAfter(30),
        ).lacksDefault,
      ).toBe(true);
    });
  });
});
