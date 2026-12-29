import {
  aNamedHost,
  minutesAfter,
} from '@runners/domain/services/host-outages.fake-spec';
import { StartableImages } from '@runners/domain/services/startable-images';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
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
    ).toEqual([{ image: RunnerImage.of(SHARED), harnesses: [] }]);
  });

  it('names once each harness that an online host has in the image, and none that is only in another image or that no online host can start', () => {
    const having = (image: string, ...ids: string[]) => ({
      image,
      isDefault: false,
      harnesses: ids.map((id) => ({ id, models: [] })),
    });

    expect(
      StartableImages.of(
        [
          aNamedHost('dev-host', {
            lastAt: 30,
            images: [having(SHARED, 'codex'), having(LOCAL, 'opencode')],
          }),
          aNamedHost('ci-host', {
            lastAt: 30,
            images: [
              having(SHARED, 'codex', 'claude-code'),
              {
                ...having(LOCAL, 'pi'),
                unavailableReason: 'Image can’t be pulled. Error: not found',
              },
            ],
          }),
          aNamedHost('old-host', { images: [having(SHARED, 'pi')] }),
        ],
        minutesAfter(30),
      ),
    ).toEqual([
      {
        image: RunnerImage.of(SHARED),
        harnesses: [HarnessId.of('codex'), HarnessId.of('claude-code')],
      },
      { image: RunnerImage.of(LOCAL), harnesses: [HarnessId.of('opencode')] },
    ]);
  });
});
