import { InvalidHostReportError } from '@runners/domain/exceptions/invalid-host-report.error';
import {
  HostImage,
  type ReportedImage,
} from '@runners/domain/value-objects/host-image.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { describe, expect, it } from 'vitest';

const DIGEST = `ghcr.io/acme/widgets@sha256:${'b'.repeat(64)}`;

const reported = (over: Partial<ReportedImage> = {}) =>
  HostImage.reported({
    image: 'ghcr.io/acme/widgets:main',
    isDefault: false,
    harnesses: [
      { id: 'claude-code', models: ['claude-sonnet-5'], version: '2.1.0' },
    ],
    ...over,
  });

const invalidAt = (over: Partial<ReportedImage>) => {
  try {
    reported(over);
  } catch (error) {
    return error instanceof InvalidHostReportError ? error.field : error;
  }

  return null;
};

describe('HostImage', () => {
  it('keeps an image a host says it can run, with the harnesses it carries', () => {
    const image = reported({
      digest: ` ${DIGEST} `,
      isDefault: true,
      release: ' 0.9.0 ',
    });

    expect(image.image.value).toBe('ghcr.io/acme/widgets:main');
    expect(image.digest?.value).toBe(DIGEST);
    expect(image.running.supports(image.image)).toBe(true);
    expect(image.running.supports(null)).toBe(true);
    expect(image.isDefault).toBe(true);
    expect(image.release).toBe('0.9.0');
    expect(image.harnesses.map((each) => each.id.value)).toEqual([
      'claude-code',
    ]);
    expect(image.isSupported).toBe(true);
  });

  it('keeps nothing for a digest, release or unavailable reason it was not given', () => {
    const image = reported({ digest: '  ', release: undefined });

    expect(image.digest).toBeNull();
    expect(image.release).toBeNull();
    expect(image.unavailableReason).toBeNull();
  });

  it('is updated since a sandbox made from another digest of its repository', () => {
    const served = reported({ digest: DIGEST });
    const older = RunnerImage.of(
      `ghcr.io/acme/widgets@sha256:${'a'.repeat(64)}`,
    );

    expect(served.updatedSince(older)).toBe(true);
    expect(served.updatedSince(RunnerImage.of(DIGEST))).toBe(false);
    expect(
      served.updatedSince(
        RunnerImage.of(`ghcr.io/acme/other@sha256:${'a'.repeat(64)}`),
      ),
    ).toBe(false);
    expect(
      served.updatedSince(RunnerImage.of('ghcr.io/acme/widgets:main')),
    ).toBe(false);
    expect(reported().updatedSince(older)).toBe(false);
    expect(
      reported({ digest: DIGEST, unavailableReason: 'gone' }).updatedSince(
        older,
      ),
    ).toBe(false);
  });

  it('is not served when the host cannot use it', () => {
    const image = reported({ unavailableReason: ' could not pull the image ' });

    expect(image.unavailableReason).toBe('could not pull the image');
    expect(image.isSupported).toBe(false);
  });

  it('rejects an image that is not a reference', () => {
    expect(invalidAt({ image: 'GHCR.io/Acme/Widgets' })).toBe('images');
    expect(invalidAt({ image: '' })).toBe('images');
  });

  it('rejects a digest that does not pin the image', () => {
    expect(invalidAt({ digest: 'ghcr.io/acme/widgets:main' })).toBe(
      'images.digest',
    );
    expect(invalidAt({ digest: 'NOT A DIGEST' })).toBe('images.digest');
  });

  it('keeps a release or unavailable reason too long to show whole, cut short', () => {
    const image = reported({
      release: 'r'.repeat(65),
      unavailableReason: 'x'.repeat(501),
    });

    expect(image.release).toHaveLength(64);
    expect(image.unavailableReason).toHaveLength(500);
    expect(image.isSupported).toBe(false);
  });
});
