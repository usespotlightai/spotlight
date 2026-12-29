import type { GitHubAppPort } from '@github/application/ports/github-app.port';
import { appJwt } from '@github/infrastructure/github/app-jwt';
import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import type { Env } from '@platform/config/env.schema';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { z } from 'zod';

const NAMING = 'reading the name of the GitHub App';

const API = 'https://api.github.com';

const ANSWERS_WITHIN_MS = 10_000;

const SERVER_ERROR = 500;

const TOO_MANY = 429;

const APP = z.object({ slug: z.string().optional() });

@Injectable()
export class GitHubAppIdentity implements GitHubAppPort {
  #slug: string | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  async installUrl(): Promise<string | null> {
    const slug = await this.slug().catch(() => null);

    return !nonEmpty(slug)
      ? slug
      : `https://github.com/apps/${slug}/installations/new`;
  }

  async slug(): Promise<string | null> {
    return this.#slug ?? (await this.named());
  }

  private async named(): Promise<string | null> {
    const response = await this.asked();

    if (response.status === TOO_MANY || response.status >= SERVER_ERROR) {
      throw new UpstreamError(NAMING, `${response.status}`, response.status);
    }

    if (!response.ok) {
      return null;
    }

    const app = APP.safeParse(await response.json().catch(() => null));

    this.#slug = app.success ? (app.data.slug ?? null) : null;

    return this.#slug;
  }

  private asked(): Promise<Response> {
    return fetch(`${API}/app`, {
      headers: {
        authorization: `Bearer ${appJwt(this.env)}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
      },
      signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
    }).catch((error: unknown) => {
      throw new UpstreamError(
        NAMING,
        error instanceof Error ? error.message : String(error),
      );
    });
  }
}
