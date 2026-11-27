# GistWise CLI

Search an Obsidian vault from the command line, without Obsidian running. Made for people and for AI agents such as Claude Code, Codex or Cursor, which can run commands themselves. Part of [GistWise](../README.md).

Every answer fits a token budget. The agent gets paths, line ranges, sizes and the matching lines first, and reads only the section it needs instead of whole notes.

## Commands

```
node dist/gistwise.mjs search "collar gps" --vault "path/to/vault"
node dist/gistwise.mjs read "Project plan" --heading "Budget" --vault "path/to/vault"
node dist/gistwise.mjs outline wiki --budget 600 --vault "path/to/vault"
```

- `search`: ranked search. Any word form in English and Russian, typos, the wrong keyboard layout, `"phrases"`, `-word`, `path:`, `file:`, `tag:`, `link:` (notes that link to a note), `[property:value]`, the same with a minus to leave out (`-path:Archive`), quotes for spaces (`path:"My projects"`). Results by section (default), note or block; `--text` adds the text.
- `read`: one section by heading, a line range, or the whole note.
- `outline`: folders with note counts and sizes, or the headings of a note with line ranges and sizes.
- `profiles`: the search profiles made in the plugin. `search ... --profile "name"` then looks only in that profile's folders and tags, with its typo setting and weights; results stay by section unless `--view` says otherwise.
- `--budget N`: the most tokens an answer may take (default 1200, `read` 2400).

## Connect your AI agent

For your convenience, GistWise offers two ways to connect. Pick the one that suits you.

**Recommended: a simple command.** Agents such as Claude Code, Codex and Cursor can run commands on their own. Paste one ready-made block into CLAUDE.md or AGENTS.md, and your agent will search the vault with GistWise instead of reading whole notes. No server, nothing to set up, nothing running in the background.

```
node dist/gistwise.mjs instructions --vault "path/to/vault"
node dist/gistwise.mjs instructions --lang ru --vault "path/to/vault"
```

**If your program works only through MCP** (for example, Claude Desktop), the same search is available as an MCP server. It is off by default and starts only when you turn it on.

```
node dist/gistwise.mjs mcp --vault "path/to/vault"
```

Either way, GistWise only reads your notes. It never changes them and never connects to the internet. The code is open, so anyone can check this.

## What it touches

- Reads `.md` files in the vault. Never writes to the vault.
- Keeps its index in the user's cache folder (`%LOCALAPPDATA%\gistwise` on Windows, `~/.cache/gistwise` elsewhere). `GISTWISE_CACHE` sets another folder, `--no-cache` turns it off.
- Makes no network connections. The bundled file uses only Node's `fs`, `path`, `os`, `crypto` and `process`.
- Reads the GistWise plugin settings from `.obsidian/plugins/gistwise/data.json`, if present, to use the same weights and excluded folders.

## Get it

Download `gistwise.mjs` from the [latest release](https://github.com/4-Humans/gistwise/releases/latest) and run it with Node 18 or newer: `node gistwise.mjs search "words" --vault "path/to/vault"`. The examples above use the path of a build from source, `dist/gistwise.mjs`.

To build it yourself: run `npm ci` in the repository root and in `cli`, then `npm run build` and `npm test` in `cli`.

## License

MIT, © 2026 4 Humans.
