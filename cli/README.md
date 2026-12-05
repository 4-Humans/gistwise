# GistWise CLI

Search an Obsidian vault from the command line, without Obsidian running. Made for people and for AI agents such as Claude Code, Codex or Cursor, which can run commands themselves. Part of [GistWise](../README.md).

The easiest way to get it is the plugin itself: **Settings → GistWise → AI agents → Connect an AI agent** puts `gistwise.mjs` into the plugin's folder, and the rows below it write the instructions into CLAUDE.md or AGENTS.md. Placed there, the tool finds its vault by itself, so `--vault` is not needed.

Every answer fits a token budget. The agent gets paths, line ranges, sizes and the matching lines first, and reads only the section it needs instead of whole notes.

## Commands

```
node gistwise.mjs search "collar gps" --vault "path/to/vault"
node gistwise.mjs read "Project plan" --heading "Budget" --vault "path/to/vault"
node gistwise.mjs outline wiki --budget 600 --vault "path/to/vault"
```

- `search`: ranked search. Any word form in English and Russian, typos, the wrong keyboard layout, `"phrases"`, `-word`, `path:`, `file:`, `tag:`, `link:` (notes that link to a note), `[property:value]`, the same with a minus to leave out (`-path:Archive`), quotes for spaces (`path:"My projects"`), `OR` and brackets for alternatives in one search (`(collar OR tracker) -path:Archive`). Results by section (default), note or block; `--text` adds the text; `--meaning` searches by meaning (other words, same idea, with closeness in percent) together with the words, once a model is downloaded in the plugin's settings; `--model fast|precise|<file or folder>` chooses one (`fast` is the thematic model, `precise` the contextual one), by default the contextual model when it is there.
- `vaults add NAME FOLDER`: remembers a vault by name, so `--vault NAME` is enough; `vaults` lists them, `vaults remove NAME` forgets one. The list is kept in the tool's settings folder (`%APPDATA%\gistwise` on Windows, `~/.config/gistwise` elsewhere; `GISTWISE_HOME` sets another).
- `read`: one section by heading, a line range, or the whole note.
- `outline`: folders with note counts and sizes, or the headings of a note with line ranges and sizes.
- `profiles`: the search profiles made in the plugin. `search ... --profile "name"` then looks only in that profile's folders and tags, with its typo setting and weights; results stay by section unless `--view` says otherwise.
- `--budget N`: the most tokens an answer may take (default 1200, `read` 2400).

## Connect your AI agent

**Recommended: a simple command.** Agents such as Claude Code, Codex and Cursor can run commands on their own. Put one ready-made block into CLAUDE.md or AGENTS.md (the plugin's settings do it with one click), and your agent will search the vault with GistWise instead of reading whole notes. No server, nothing running in the background.

```
node gistwise.mjs instructions --vault "path/to/vault"
node gistwise.mjs instructions --lang ru --vault "path/to/vault"
```

**If your program works only through MCP** (for example, Claude Desktop), the same search is available as an MCP server over standard input and output. It starts only when the program starts it.

```
node gistwise.mjs mcp --vault "path/to/vault"
```

Either way, GistWise only reads your notes. It never changes them and never connects to the internet. The code is open, so anyone can check this.

## What it touches

- Reads `.md` files in the vault. Never writes to the vault.
- Keeps its index in the user's cache folder (`%LOCALAPPDATA%\gistwise` on Windows, `~/.cache/gistwise` elsewhere). `GISTWISE_CACHE` sets another folder, `--no-cache` turns it off.
- Makes no network connections. For `--meaning` it reads the model the plugin downloaded: the contextual one in `plugins/gistwise/meaning-precise` (with ONNX Runtime's `ort.wasm` the plugin puts there), or the thematic one, `plugins/gistwise/meaning.bin`; without either, the search is by words and the answer says so. With the contextual model it takes the vectors the plugin has already read, reads the rest itself and keeps them next to its index. The bundled file uses only Node's `fs`, `path`, `os`, `crypto`, `timers`, `module` and `process`, and has no other dependencies to install.
- Leaves out what Obsidian's **Excluded files** leave out.
- Reads the GistWise plugin settings from `plugins/gistwise/data.json` in the vault's config folder (`.obsidian` unless renamed; `GISTWISE_CONFIG_DIR` names it), if present, to use the same weights, excluded folders and profiles. Hidden folders are skipped, as Obsidian does.

## Get it

Get `gistwise.mjs` from the plugin's settings (above), or build it from source (below), and run it with Node 20.16 or newer: `node gistwise.mjs search "words" --vault "path/to/vault"`. A build from source is at `dist/gistwise.mjs`.

To build it yourself: run `npm ci` in the repository root and in `cli`, then `npm run build` and `npm test` in `cli`.

## License

[Apache License 2.0](https://github.com/4-Humans/gistwise/blob/main/LICENSE), © 2026 [4 Humans](https://4humans.io). See [NOTICE](https://github.com/4-Humans/gistwise/blob/main/NOTICE) for the software it includes.
