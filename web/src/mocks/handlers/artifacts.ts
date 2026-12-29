import { http, HttpResponse, type RequestHandler } from 'msw';

import type { ArtifactContentLinksResponseDto } from '@/lib/api';
import { api, json, noContent, notFound } from '@/mocks/http';
import { artifactStore, contentOf } from '@/mocks/world/artifacts';

const TEAM = '/teams/:teamId/artifacts';

const found = (id: unknown) =>
  artifactStore().artifacts.find((each) => each.id === id);

export const artifactHandlers: readonly RequestHandler[] = [
  api.get(TEAM, ({ request }) => {
    const agent = new URL(request.url).searchParams.get('agent');

    return json(
      artifactStore().artifacts.filter((each) => each.agentId === agent),
    );
  }),

  api.get(`${TEAM}/:artifactId`, ({ params }) => {
    const artifact = found(params.artifactId);

    return artifact ? json(artifact) : notFound();
  }),

  api.get(`${TEAM}/:artifactId/versions/:version/content`, ({ params }) => {
    const version = found(params.artifactId)?.versions.find(
      (each) => each.number === Number(params.version),
    );

    if (!version) {
      return notFound();
    }

    const body = contentOf(String(params.artifactId), version.number) ?? '';
    // A frame does not go through the mock API, so its page is in the address.
    const url =
      version.format === 'page'
        ? `data:text/html;charset=utf-8,${encodeURIComponent(body)}`
        : `/api/artifact-content/${String(params.artifactId)}~${version.number}`;

    return json<ArtifactContentLinksResponseDto>({
      format: version.format,
      url,
      downloadUrl: `data:application/octet-stream,${encodeURIComponent(body)}`,
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    });
  }),

  http.get('/api/artifact-content/:token', ({ params }) => {
    const [id, number] = String(params.token).split('~');
    const body = contentOf(id, Number(number));

    return body === null ? notFound() : HttpResponse.text(body);
  }),

  api.post(`${TEAM}/:artifactId/share`, ({ params }) => {
    const store = artifactStore();
    store.artifacts = store.artifacts.map((each) =>
      each.id === params.artifactId ? { ...each, sharedWithTeam: true } : each,
    );

    return noContent();
  }),

  api.delete(`${TEAM}/:artifactId`, ({ params }) => {
    const store = artifactStore();
    store.artifacts = store.artifacts.filter(
      (each) => each.id !== params.artifactId,
    );

    return noContent();
  }),
];
