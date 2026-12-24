import {
  aNamedHost,
  minutesAfter,
} from '@runners/domain/services/host-outages.fake-spec';
import { StartableImages } from '@runners/domain/services/startable-images';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { describe, expect, it } from 'vitest';

const LOCAL = 'spotlight-runner:local';
const SHARED = 'ghcr.io/acme/runner:main';

describe('StartableImages.of', () => {
  it('names once each image that an online host can start, and none of an offline host', () => {
    const shared = { image: SHARED, isDefault: true, harnesses: [] };

    expect(
      StartableImages.of(
        [
          aNamedHost('dev-host', {
            lastAt: 30,
            images: [
              shared,
              {
                image: LOCAL,
                isDefault: false,
                harnesses: [],
                unavailableReason: 'Image can’t be pulled. Error: not found',
              },
            ],
          }),
          aNamedHost('ci-host', { lastAt: 30, images: [shared] }),
          aNamedHost('old-host', { images: [{ ...shared, image: LOCAL }] }),
        ],
        minutesAfter(30),
      ),
    ).toEqual([RunnerImage.of(SHARED)]);
  });
});
