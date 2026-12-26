import type {
  SessionHeaders,
  SessionReaderPort,
  SessionReading,
  SessionUser,
} from '@identity/application/ports/session-reader.port';
import { AUTH } from '@identity/infrastructure/auth/auth.constants';
import { Inject, Injectable } from '@nestjs/common';
import { isAPIError } from 'better-auth/api';
import { fromNodeHeaders } from 'better-auth/node';

export interface SessionAuth {
  readonly api: {
    getSession(context: {
      headers: Headers;
      query?: { disableRefresh: boolean };
    }): Promise<{ readonly user: SessionUser } | null>;
  };
}

@Injectable()
export class BetterAuthSessionReader implements SessionReaderPort {
  constructor(@Inject(AUTH) private readonly auth: SessionAuth) {}

  read(
    headers: SessionHeaders,
    reading?: SessionReading,
  ): Promise<SessionUser | null> {
    return this.userOf(fromNodeHeaders(headers), reading);
  }

  readBearer(
    token: string,
    reading?: SessionReading,
  ): Promise<SessionUser | null> {
    return this.userOf(
      new Headers({ authorization: `Bearer ${token}` }),
      reading,
    );
  }

  private async userOf(
    headers: Headers,
    reading: SessionReading = { extend: true },
  ): Promise<SessionUser | null> {
    const session = await this.auth.api
      .getSession({ headers, query: { disableRefresh: !reading.extend } })
      .catch((error: unknown) => {
        if (isAPIError(error) && error.statusCode === 401) {
          return null;
        }
        throw error;
      });

    if (!session) {
      return null;
    }

    const { id, email, name } = session.user;
    return { id, email, name };
  }
}
