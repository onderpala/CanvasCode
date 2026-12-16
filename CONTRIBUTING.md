# Contributing

Thank you for helping. Bug reports, plugins and changes to the app are all welcome.

## Plugins first

Much of what you may want to add can be a plugin, without changing the app and without waiting
for anyone. [docs/plugins.md](docs/plugins.md) explains how. If the plugin API lacks something
you need, open an issue that says what you want to build: that is how the API grows.

Share a plugin in your own repository with the topic `canvascode-plugin`. The ones in
`examples/plugins` come with the app; a new one there should be

- useful to many people, or show a part of the API that no other example shows,
- small enough to read in one sitting, with no build step and no dependencies,
- asking for no more permissions than it needs,
- readable in the light and the dark theme.

## The app

```sh
npm install
npm run dev
```

Changes to the page show at once; changes in `electron/` restart the app. Before a pull request:

```sh
npm run typecheck
npm test
```

- Keep a pull request to one subject, and say what it changes for someone using the app.
- Panning and zooming must stay smooth with 2,000 files. Work that grows with the number of
  files does not belong in a frame.
- The page never gets more of the system than it needs: add a narrow call in `electron/preload.ts`
  and check its input in the main process.
- Text in the app is in plain English: say what happens, not how it works inside.

## Security problems

Please do not open a public issue for these. Use **Report a vulnerability** under the Security
tab of the repository.
