import type { IncomingMessage } from 'node:http';

const JSON_TYPE = /^\s*application\/json\s*(?:;|$)/i;

const CHARSET = /;\s*charset\s*=\s*"?([^\s";]+)/i;

export const isJson = ({
  headers,
}: Pick<IncomingMessage, 'headers'>): boolean =>
  JSON_TYPE.test(headers['content-type'] ?? '');

export const charsetOf = ({
  headers,
}: Pick<IncomingMessage, 'headers'>): string =>
  CHARSET.exec(headers['content-type'] ?? '')?.[1]?.toLowerCase() ?? 'utf-8';
