export const STARTING_CHECK_SECONDS = 2;

export const STARTING_HEADER = 'X-Spotlight-Starting';

const checksForServer = `<script>
const check = async () => {
  try {
    const answer = await fetch(location.href, { method: 'HEAD', cache: 'no-store' });
    if (answer.headers.get('${STARTING_HEADER}') !== 'true') {
      location.reload();
      return;
    }
  } catch {}
  setTimeout(check, ${STARTING_CHECK_SECONDS * 1000});
};
setTimeout(check, ${STARTING_CHECK_SECONDS * 1000});
</script>
<noscript><meta http-equiv="refresh" content="${STARTING_CHECK_SECONDS}"></noscript>`;

const page = (
  title: string,
  text: string,
  starting: boolean,
): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 14px/1.5 system-ui, sans-serif; background: Canvas; color: CanvasText; }
  main { max-width: 28rem; padding: 2rem; text-align: center; }
  h1 { margin: 0 0 0.5rem; font-size: 1rem; font-weight: 500; }
  p { margin: 0; opacity: 0.6; }
  .spinner { width: 1.25rem; height: 1.25rem; margin: 0 auto 1rem; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; opacity: 0.6; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
${starting ? checksForServer : ''}
</head>
<body>
<main>
${starting ? '<div class="spinner" aria-hidden="true"></div>' : ''}
<h1>${title}</h1>
<p>${text}</p>
</main>
</body>
</html>
`;

const response = (html: string, starting: boolean): string => {
  const body = Buffer.from(html, 'utf8');

  return [
    'HTTP/1.1 503 Service Unavailable',
    'Content-Type: text/html; charset=utf-8',
    `Content-Length: ${body.length}`,
    'Cache-Control: no-store',
    `Retry-After: ${STARTING_CHECK_SECONDS}`,
    ...(starting ? [`${STARTING_HEADER}: true`] : []),
    'Connection: close',
    '',
    html,
  ].join('\r\n');
};

export const startingResponse = (port: number): string =>
  response(
    page(
      `Starting port ${port}`,
      'The task’s sandbox opens and the server starts in it. This page shows the server when it is ready.',
      true,
    ),
    true,
  );

export const notStartedResponse = (port: number): string =>
  response(
    page(
      `Port ${port} did not start`,
      `The server stopped, or listens on another port. Ask the agent to read /tmp/spotlight-server-${port}.log, or click the server on the task again.`,
      false,
    ),
    false,
  );
