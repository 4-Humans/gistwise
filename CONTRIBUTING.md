# Contributing to GistWise

Thank you for helping. Bug reports, ideas, translations and code are all welcome.

## Report a bug or ask for a feature

Open an [issue](https://github.com/4-Humans/gistwise/issues) and include:

- your Obsidian version and platform (Windows, macOS, Linux, Android, iOS);
- what you did, what you expected and what happened;
- the query you typed, and a screenshot if it helps.

You can also write to [support@4humans.io](mailto:support@4humans.io).

## Improve a translation

The interface strings are in `src/locales/`, one file per language; `en.ts` is the reference.
Keep the keys and the placeholders (`${name}`, `${n}`) as they are.

## Change the code

```bash
npm install
npm run dev     # rebuild on change
npm run build   # type check and production build
npx eslint .    # lint with the official Obsidian rules
npm test        # tests for the engine, the query and the interface helpers
node tests/check-release.mjs   # what a release and the Obsidian directory expect
```

The command line tool for AI agents lives in `cli/` and shares the search engine in `src/engine/`. The plugin's build (`npm run build` in the root) builds it too and carries it inside `main.js`; **Connect an AI agent** in the settings writes it out as `gistwise.mjs`. The root `npx eslint .` checks `cli/src` with the same rules as the plugin, as the Obsidian directory does. To work on the tool alone:

```bash
cd cli
npm install
npm run build   # dist/gistwise.mjs
npm test
```

To try your build, copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/gistwise/` and reload Obsidian.

Please keep to these rules, they are what the plugin promises its users:

- no network requests, no telemetry, no external runtime code;
- GistWise only reads notes, it never changes them;
- the public Obsidian API, and nothing newer than `minAppVersion` in `manifest.json` without a version check; the two internal spots (opening the plugin's settings tab, renaming a settings page's title) check before every access and do nothing if it is missing;
- text from notes and settings is shown as text, never as HTML;
- the plugin runs on phones too, so no Node modules in `src/`.

Open a pull request against `main` with a short description of what changes for the user. Run the build, lint and tests first.

## Releases

Releases are built by GitHub Actions (`.github/workflows/release.yml`): when a release is published, the workflow builds the plugin (with the command line tool inside `main.js`), tests the tool, signs the files with artifact attestations and attaches `main.js`, `manifest.json` and `styles.css`. The release tag must match the version in `manifest.json`, without a "v". Obsidian installs the release that `manifest.json` on `main` names, so `manifest.json` keeps the published version while the next one is prepared (`package.json` and the rest already carry it), and is raised in the last commit before the release.

## License

By contributing you agree that your contribution is released under the [Apache License 2.0](LICENSE).
