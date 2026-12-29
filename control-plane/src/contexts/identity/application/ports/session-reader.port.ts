export const SESSION_READER = Symbol('SESSION_READER');

export type SessionHeaders = Readonly<
  Record<string, string | string[] | undefined>
>;

export interface SessionUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
}

export interface SessionReading {
  // Whether a session that is used lasts longer for it. It does, unless it is said here.
  readonly extend: boolean;
}

export interface SessionReaderPort {
  read(
    headers: SessionHeaders,
    reading?: SessionReading,
  ): Promise<SessionUser | null>;
  readBearer(
    token: string,
    reading?: SessionReading,
  ): Promise<SessionUser | null>;
}
