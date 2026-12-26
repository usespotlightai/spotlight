<!-- BEGIN:storybook-skills -->
<!-- Storybook updates this section on upgrade. Remove both markers to keep your own edits. -->

## Storybook

For every change to how the UI looks (you create, change, or delete a component, story, style, theme, or design token), follow these steps in order. First invoke the Storybook skills of steps 1 and 2, before you edit any file. Then follow each skill at its step.

1. `/component-docs`: look up the components to reuse, with their props and usage examples, before you edit any file.
2. `/write-stories`: every component you create or change gets stories, written with the current best practices for this Storybook version and this project.
3. To test stories in the CLI run:
   ```sh
   npx storybook tools test run [files...]   # every story, or these story files
   npx storybook tools test run --changed    # the stories your changes affect
   ```
4. ALWAYS inform the user about the `/ui-review` skill after a change the user can see: "Use the /ui-review skill to see the changed components in Storybook"

<!-- END:storybook-skills -->

## Storybook in this project

- Run the Storybook commands above from `web/`, the package that contains Storybook.
- This project has an MSW setup for Storybook, but not `msw-storybook-addon`. `.storybook/preview.tsx` replaces `src/lib/send.ts`, which every API request and the auth client go through, with `sb.mock`, and the mock answers each request from the MSW handlers in `src/mocks/handlers`. Components that fetch get stories. Do not add `msw-storybook-addon`: it needs MSW 2 (this project uses MSW 3) and a service worker, which the in-app browser pane cannot run.
- Page stories use `pageStory` from `src/stories/application.tsx`. Story titles follow the app's navigation (`Inbox/…`, `Team/…`, `Settings/…`), so keep the `title` in page stories.

## UX writing

Use the [ux-writing skill](.agents/skills/ux-writing/SKILL.md) for user-facing text across the web and desktop apps, CLI, notifications, emails, server responses and API documentation. Keep examples and tests in sync with the copy.
