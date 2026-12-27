// Draws the picture that each agent has in Slack, with the avatars of the app. Run it after a change to a shape or a color. It needs Google Chrome.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';
import { createServer } from 'vite';

const WEB = fileURLToPath(new URL('..', import.meta.url));

const PICTURES = fileURLToPath(
  new URL(
    '../../control-plane/src/contexts/integrations/infrastructure/slack/agent-pictures/',
    import.meta.url,
  ),
);

const server = await createServer({
  root: WEB,
  logLevel: 'error',
  server: { port: 0 },
});
await server.listen();

const browser = await chromium.launch({ channel: 'chrome' });

try {
  const page = await browser.newPage();
  await page.route('**/draws-pictures', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  );
  await page.goto(
    new URL('/draws-pictures', server.resolvedUrls.local[0]).href,
  );

  const pictures = await page.evaluate(async () => {
    const {
      AGENT_COLORS,
      AGENT_SHAPES,
      EYE_COLOR,
      MOOD_STATES,
      SHAPE_DEFINITIONS,
    } = await import('/src/lib/agent-avatar.ts');
    const { avatarOf } = await import('/src/lib/agent-response.ts');
    const { mountAvatar } = await import('/src/lib/mount-avatar.ts');

    // Slack takes no icon smaller than this.
    const SIZE = 512;
    const AVATAR = 432;
    const TINT = 0.82;

    const drawn = async (shape, color) => {
      const host = document.createElement('div');
      host.style.width = `${AVATAR}px`;
      host.style.height = `${AVATAR}px`;
      document.body.replaceChildren(host);

      const avatar = mountAvatar(host, {
        definition: SHAPE_DEFINITIONS[shape],
        color,
        eyeColor: EYE_COLOR,
        state: MOOD_STATES.idle,
        still: true,
        follows: false,
        pokeable: false,
      });
      await new Promise((done) => setTimeout(done, 120));

      const picture = document.createElement('canvas');
      picture.width = SIZE;
      picture.height = SIZE;
      const ctx = picture.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.fillStyle = `rgb(255 255 255 / ${TINT})`;
      ctx.fillRect(0, 0, SIZE, SIZE);

      const source = host.querySelector('canvas');
      const reach = source.width / window.devicePixelRatio;
      ctx.drawImage(
        source,
        (SIZE - reach) / 2,
        (SIZE - reach) / 2,
        reach,
        reach,
      );
      avatar.destroy();

      return picture.toDataURL('image/png').split(',')[1];
    };

    const all = {};

    for (const shape of AGENT_SHAPES) {
      for (const color of AGENT_COLORS) {
        const look = avatarOf({ shape, color });
        all[`${look.shape}-${look.color}.png`] = await drawn(shape, color);
      }
    }

    return all;
  });

  await mkdir(PICTURES, { recursive: true });
  await Promise.all(
    Object.entries(pictures).map(([name, picture]) =>
      writeFile(`${PICTURES}${name}`, Buffer.from(picture, 'base64')),
    ),
  );
} finally {
  await browser.close();
  await server.close();
}
