import { type Client, mergeHeaders } from '@/lib/api/client';
import type { CreateClientConfig } from '@/lib/api/client.gen';
import { t } from '@/lib/i18n';
import { send } from '@/lib/send';

export const createClientConfig: CreateClientConfig = (config) => ({
  ...config,
  fetch: send,
  headers: mergeHeaders(config?.headers, { 'Spotlight-Client': 'web' }),
});

// A proxy or gateway can answer for the API while it restarts, sometimes with
// an HTML page and a 200. That page is never data: kept as data, it would be
// cached and restored on every load. Failed answers are left alone: they are
// already errors, and a text refusal carries the server's own words.
export class UnreadableAnswer extends Error {
  constructor() {
    super(t('common.apiClient.answerCouldNotBeRead'));
    this.name = 'UnreadableAnswer';
  }
}

const mediaTypeOf = (response: Response): string =>
  (response.headers.get('Content-Type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();

const isJson = (mediaType: string): boolean =>
  mediaType === 'application/json' || mediaType.endsWith('+json');

// Pages and plain text are what a proxy sends in the API's place. Other
// non-JSON types (an archive download, say) are answers a caller can ask for.
const isPage = (mediaType: string): boolean =>
  mediaType === '' ||
  mediaType.startsWith('text/') ||
  mediaType === 'application/xhtml+xml';

const expectsJson = (parseAs: string | undefined): boolean =>
  parseAs === undefined || parseAs === 'auto' || parseAs === 'json';

const hasBody = async (response: Response): Promise<boolean> =>
  response.status !== 204 &&
  response.headers.get('Content-Length') !== '0' &&
  (await response.clone().text()) !== '';

const refuseUnreadableAnswer = async (
  response: Response,
  _request: Request,
  options: { readonly parseAs?: string },
): Promise<Response> => {
  const mediaType = mediaTypeOf(response);

  if (
    !response.ok ||
    !expectsJson(options.parseAs) ||
    isJson(mediaType) ||
    !isPage(mediaType) ||
    !(await hasBody(response))
  ) {
    return response;
  }

  throw new UnreadableAnswer();
};

// A successful answer labelled JSON that does not parse is no answer either.
// Parsing is the only step after a successful answer that can throw a
// SyntaxError: the SDK sets no response transformers or validators.
const unparsedAsUnreadable = (
  thrown: unknown,
  response: Response | undefined,
): unknown =>
  thrown instanceof SyntaxError && response?.ok === true
    ? new UnreadableAnswer()
    : thrown;

export const checkAnswers = (apiClient: Client): void => {
  apiClient.interceptors.response.use(refuseUnreadableAnswer);
  apiClient.interceptors.error.use(unparsedAsUnreadable);
};
