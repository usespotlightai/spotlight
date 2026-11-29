import { InvalidNoticeError } from '@work/domain/exceptions/invalid-notice.error';

const MAX_LENGTH = 300;

const MAX_LABEL = 60;

const SEGMENT = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/;

const PARAMETER = /^[A-Za-z0-9_~-]+=[A-Za-z0-9._~-]+$/;

const validQuery = (query: string | undefined): boolean =>
  query === undefined || query.split('&').every((each) => PARAMETER.test(each));

export class NoticeLink {
  private constructor(
    readonly path: string,
    readonly label: string,
  ) {}

  static of(input: { path: string; label: string }): NoticeLink {
    const [path, query, ...rest] = input.path.split('?');
    const label = input.label.trim();

    if (
      input.path.length > MAX_LENGTH ||
      rest.length > 0 ||
      path.split('/').some((each) => !SEGMENT.test(each)) ||
      !validQuery(query)
    ) {
      throw new InvalidNoticeError(
        `link must be a relative path within its team with an optional query, at most ${MAX_LENGTH} characters`,
      );
    }
    if (!label || label.length > MAX_LABEL) {
      throw new InvalidNoticeError(
        `link label must be 1 to ${MAX_LABEL} characters`,
      );
    }

    return new NoticeLink(input.path, label);
  }

  equals(other: NoticeLink): boolean {
    return this.path === other.path && this.label === other.label;
  }
}
