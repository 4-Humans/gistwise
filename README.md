# GistWise

Easy for humans. Frugal for AI. Best-in-class search.

GistWise is a search plugin for Obsidian with ranked results and deep settings.

![GistWise: typing a query, a query in the wrong keyboard layout, and the query builder](images/demo.gif)

## What it does

- Ranks results by relevance (BM25F) with adjustable weights for title, aliases, headings, tags, properties, path and text.
- Shows results as whole notes, sections or single blocks.
- Understands word forms in English and Russian, and treats ё and е as the same letter.
- Forgives typos and fixes text typed in the wrong keyboard layout.
- Explains why each result was found and estimates its size in tokens.
- Supports "phrases", -exclusions, `path:`, `file:`, `tag:`, `link:` (notes that link to a note), `[property]` and `[property:value]`; a minus turns a condition around (`-path:Archive`, `-tag:#old`), quotes allow spaces (`path:"My projects"`).
- Query builder: buttons add a folder, tag, property, note name, a note they link to, a phrase or a word to leave out, picked from lists of what the vault holds; the conditions show as chips, one click turns one around, the cross takes it out.
- Remembers recent searches on this device only, with back and forward like in a browser.
- Keeps the found words marked in the opened note, in any form, until Esc or a new search; F3 and Shift+F3 step through them.
- A side panel for going through results: the list stays while notes open, and the chosen result is shown below it as in reading view, with the words marked. Ctrl+hover over a result shows Obsidian's page preview.
- Search profiles: saved ways of searching under a name, each with its own folders, tags, view, typo setting, weights and number of results.

![Ranked results with the reason for every match and its size in tokens](images/search.png)

![Text typed in the wrong keyboard layout is searched as meant](images/keyboard-layout.png)

## Install

In Obsidian, open **Settings → Community plugins → Browse**, search for **GistWise**, then install and enable it.

To install by hand, download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/4-Humans/gistwise/releases/latest) into `<vault>/.obsidian/plugins/gistwise/`, then enable GistWise in **Settings → Community plugins**.

## Use

On a computer the search panel is always at hand: a small field at the top center of the window. Start typing and the results open below it. Drag the panel by the strip above the field to put it anywhere; double-click the strip to bring it back. The button on the right folds the panel into a small round button with a magnifier; click it to unfold.

Use ↑ and ↓ to move, Enter to open, Ctrl/Cmd+Enter to open in a new tab, Alt+← and Alt+→ for earlier searches, Esc to fold the results. The command **GistWise: Open search** (set any hotkey for it) and the ribbon icon put the cursor in the field. On phones, and with the panel switched off in the settings, the search opens in a window.

For a longer look, the button with a panel icon next to the field (or the command **GistWise: Open search in the side panel**) moves the search to the right side panel. There a click chooses a result and shows it below the list; a second click or Enter opens the note.

Profiles are made in the settings under **Search profiles**. Once there is one, a chip with the profile's name shows at the start of the field: click it to pick another, or press Alt+1…9 (Alt+1 is **All**, the whole vault). Each profile also has a command, so it can get its own hotkey. When a profile hides results the whole vault would give, the count line says how many more there are, and one click searches everywhere. The chosen profile is remembered on each device; the profiles themselves are kept in the plugin's settings in the vault.

![Results by section](images/sections.png)

![The side panel: the chosen result is shown below the list with the words marked](images/side-panel.png)

![Search profiles](images/profiles.png)

## Query syntax

Type the conditions by hand, or open the query builder (the funnel button above the results) and add them with a click.

| Write | Finds |
| --- | --- |
| `collar gps` | Notes with both words, in any form |
| `"smart collar"` | The words side by side, in this order |
| `-cat` | Leaves out results with this word |
| `path:Projects` or `path:"My projects"` | Only notes in a folder |
| `file:plan` | Only notes whose name has the word |
| `tag:#idea` | Only notes with the tag (nested tags count) |
| `link:Roadmap` | Only notes that link to the note "Roadmap" |
| `[status]` or `[status:done]` | Only notes with the property, or with this value |
| `-path:Archive`, `-tag:#old`, `-[status:done]`, `-link:Roadmap` | The same conditions turned around |

A condition alone is a search too: `tag:#idea -path:Archive` lists every note with the tag outside the archive.

![The query builder: conditions as chips, one click turns one around](images/query-builder.png)

## For AI agents

For your convenience, GistWise also helps AI agents search your vault without reading whole notes. The [`cli`](cli/README.md) folder holds a command line tool with the same search engine. Agents that can run commands (Claude Code, Codex, Cursor) use it directly: no server, nothing to set up. For programs that work only through MCP, an MCP mode is there too, off by default.

GistWise only reads your notes. It never changes them and never connects to the internet. The code is open, so anyone can check this.

The command line tool is attached to every [release](https://github.com/4-Humans/gistwise/releases/latest) as `gistwise.mjs`, one file that runs with Node 18 or newer.

## Data and privacy

- No network connections, no accounts, no telemetry.
- The search index is kept in memory while Obsidian runs and is built again at start.
- Settings and search profiles are saved in the plugin's `data.json` in the vault. Recent searches, the chosen profile and the panel's place are kept on this device only, inside Obsidian, never in the vault's files.

## License

MIT, © 2026 4 Humans.
