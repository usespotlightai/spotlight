# web

React SPA (Vite), served at https://app.dev.usespotlight.ai. Setup:
[root README](../README.md).

Dependencies live in a container volume, so run everything inside the service:

```bash
docker compose exec -T web npm install <package>
docker compose exec -T web npm test
docker compose exec -T web npm run check           # oxfmt and type-aware oxlint
docker compose exec -T web npm run api:generate    # client in src/lib/api from control-plane/openapi.json
docker compose exec -T web npm run icons           # assets/icons → src/components/shared/icons
```

The story tests run every Storybook story in headless Chromium. The container has
no browser, so run them on the host:

```bash
npx playwright install chromium
npm run test:storybook
```

## Text and languages

Follow the [Spotlight UX writing guide](../.agents/skills/ux-writing/SKILL.md) when writing or reviewing interface text.

The text that a person reads is in `src/locales/en`, one JSON file per area of
the app. Do not write it in the code: lint refuses text in JSX.

```tsx
t('hold.resumeDialog.title');
t('board.taskActions.deleteTitle', { title });
t('runs.runChanges.filesChanged', { count }); // …_one and …_other
<Translated message="…" parts={{ station: <Mention>{name}</Mention> }} />; // “… moved to <station/>”
```

- Give `t` a literal key. The types then refuse a key that does not exist, and
  a test refuses a message that nothing uses. In development and in tests, a
  message without one of its values throws.
- Name a key `area.component.message` after what the message is for, not after
  its words: `title`, `emptyDescription`, `saveError`, `retry`. The name must
  still fit when somebody rewords the text. Use at most four words.
- Group three or more messages that an id chooses: `runs.run.waitReason.hostsPull`.
- Share a key only for the plain buttons and their states in `common.action`,
  and for formatted units and counts, such as `common.duration`. The same English
  word can need different translations in other places.
- Write one message for one sentence. Do not join parts of a sentence, because
  the order of the words is different in other languages.
- Compare ids, never translated text.
- Keep commands, paths, URLs, ids and developer errors in the code, and pass
  those that a sentence names as values.

Constants read `t` when their module loads, so a change of language must reload
the page. English is the only language now. To add one, copy `src/locales/en`,
translate the JSON files, and set `LANGUAGE` and `resources` in
`src/lib/i18n.ts` from the choice of the person before anything else loads.
