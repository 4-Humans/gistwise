# GistWise

Easy for humans. Frugal for AI. Best-in-class search.

GistWise is a search plugin for Obsidian with ranked results and deep settings.

![GistWise: typing a query, a query in the wrong keyboard layout, and the query builder](images/demo.gif)

## What it does

- Ranks results by relevance (BM25F) with adjustable weights for title, aliases, headings, tags, properties, path and text.
- Shows results as whole notes, sections or single blocks.
- Understands word forms in 15 languages: Czech, Danish, Dutch, English, Finnish, French, German, Italian, Norwegian, Polish, Portuguese, Russian, Spanish, Swedish and Turkish. It tells the language of each paragraph by itself, finds words typed without accents ("gozler" finds "gözler") and treats ё and е as the same letter. Chinese and Japanese text is split into words, and Korean words are found without their particles.
- Forgives typos and fixes text typed in the wrong keyboard layout.
- Explains why each result was found and estimates its size in tokens.
- Optional search by meaning: finds notes that say the same in other words, with how close each one is in percent. Two models to choose from, thematic or contextual; both run on your device, phones included.
- Supports "phrases", -exclusions, `path:`, `file:`, `tag:`, `link:` (notes that link to a note), `[property]` and `[property:value]`; a minus turns a condition around (`-path:Archive`, `-tag:#old`), quotes allow spaces (`path:"My projects"`); `OR` and brackets join alternatives (`(collar OR tracker) -path:Archive`).
- Query builder: buttons add a folder, tag, property, note name, a note they link to, a phrase or a word to leave out, picked from lists of what the vault holds; the conditions show as chips, one click turns one around, the cross takes it out.
- Remembers recent searches on this device only, with back and forward like in a browser.
- Keeps the found words marked in the opened note, in any form, until Esc or a new search; F3 and Shift+F3 step through them.
- A side panel for going through results: the list stays while notes open, and the chosen result is shown below it as in reading view, with the words marked. Ctrl+hover over a result shows Obsidian's page preview.
- Search profiles: saved ways of searching under a name, each with its own folders, tags, view, typo setting, weights and number of results.
- Fits your theme: with any theme other than Obsidian's own, the panel, its buttons and arrows, the chosen result, the marked words and the query conditions look as the theme draws its own parts; with Obsidian's own theme it keeps the bright colors of 4 Humans. The text has the theme's sizes unless you choose your own.
- Speaks the language of your Obsidian: English, Chinese (Simplified and Traditional), French, German, Italian, Japanese, Korean, Polish, Portuguese, Russian, Spanish and Turkish.

![Ranked results with the reason for every match and its size in tokens](images/search.png)

![Text typed in the wrong keyboard layout is searched as meant](images/keyboard-layout.png)

## Install

In Obsidian, open **Settings → Community plugins → Browse**, search for **GistWise**, then install and enable it.

To install by hand, download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/4-Humans/gistwise/releases/latest) into `<vault>/.obsidian/plugins/gistwise/`, then enable GistWise in **Settings → Community plugins**.

## Use

The search is always at hand and out of the way: every tab has a search button in its header, next to its own buttons. Click it, and the field opens below the header; start typing and the results open below the field. Esc, a click elsewhere or an opened note hides it again, so nothing covers the note's title while you read. Drag the panel by the strip above the field to put it anywhere; double-click the strip to bring it back.

Use ↑ and ↓ to move, Enter to open, Ctrl/Cmd+Enter to open in a new tab, Alt+← and Alt+→ for earlier searches, Esc to hide the panel. The command **GistWise: Open search** (set any hotkey for it) and the ribbon icon open it too. On a phone the search waits as a magnifier at the bottom center, just above Obsidian's bottom bar. A tap gives the search field under Obsidian's top bar, without the keyboard; a tap in the field opens the panel and the keyboard; a tap elsewhere goes one step back, and what you typed stays. The results list shows whole rows and makes room for the keyboard, in portrait and landscape and on tablets. Hold the magnifier for a moment to drag it anywhere; if something covers it, hold its place to bring it up. With the panel switched off in the settings, the search opens in a window.

![On a phone: the panel across the screen with results, and folded into a magnifier](images/phone.png)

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
| `collar OR tracker` | Notes with either word; a note with both stands higher |
| `(path:Work OR path:Science) plan` | Brackets keep conditions together: "plan" in either folder |
| `-(old plan)` | Leaves out results that have the whole group |

A condition alone is a search too: `tag:#idea -path:Archive` lists every note with the tag outside the archive.

Words side by side must all be there, and they bind before `OR`, as in Obsidian's own search: `smart collar OR tracker` is "smart collar" or "tracker". `OR` is written in capitals; a lower-case "or" is a plain word. The query builder has buttons for both, shows each alternative as a chip and draws a frame around a group.

![The query builder: conditions as chips, one click turns one around](images/query-builder.png)

## Search by meaning

Search by words finds the words you typed, in any form. Search by meaning also finds notes that say the same thing in other words: "my dog is sad" finds a note about a pet that misses its owner, and a query in English finds a note in Russian.

![Search by meaning: how costly finds the notes about prices, each with how close it is](images/meaning.png)

It needs a small language model, which is not part of the plugin. Press **By meaning** next to the result views: a window says what the model is and how big, with a **Download** button (the same is in **Settings → GistWise → Search by meaning**). The plugin downloads it once from Hugging Face (111 MB), checks it byte for byte, and keeps a file of about 28 MB, `meaning.bin`, in its own folder. From then on **By meaning** switches the search: on, results are ranked by meaning, and each shows how close it is in percent. With the thematic model a result that has every word of the query stays near the top; the contextual model ranks by meaning alone, closest first. Conditions such as `path:`, `tag:` and `-word` work as usual. **Remove the model** in the same place deletes the file.

There are two models; **Settings → GistWise → Search by meaning → Model** chooses one on each device:

- **Thematic**: [static-similarity-mrl-multilingual-v1](https://huggingface.co/sentence-transformers/static-similarity-mrl-multilingual-v1) by Sentence Transformers (Apache-2.0). Finds notes on the same topic even when they use other words: it reads each paragraph together with the note's title, aliases and tags, and answers instantly. Downloaded once (111 MB), about 28 MB stay as `meaning.bin`.
- **Contextual**: [bekko-embedding-v1-a8m](https://huggingface.co/hotchpotch/bekko-embedding-v1-a8m) by hotchpotch (MIT). Reads each section whole, with its headings, and understands questions and whole phrases in their context. While it runs it needs about 450 MB of memory (up to about 650 MB while it loads): on a phone with little memory, the thematic model is the lighter choice. Downloaded once (165 MB) into the folder `meaning-precise`. It runs in a worker of its own with [ONNX Runtime for the web](https://github.com/microsoft/onnxruntime) (MIT), which the plugin carries packed with Brotli and unpacks with the [brotli](https://github.com/devongovett/brotli.js) decoder (MIT), so Obsidian stays responsive. Its first reading of the notes takes a few minutes, about 3 on a laptop for a vault of 12,000 paragraphs; a message says how long and another says when it is done. What it has read is kept in `meaning-precise/vectors.bin`, so later only new and changed notes are read.

**How the contextual model fits in a phone's memory.** The model file is used as published, unchanged; what changes is how it is run. Most of the file (98 of 130 MB) is its word table: 256,000 words, 384 numbers each, stored as bytes with a scale per word. Given to ONNX Runtime whole, that table is held up to three times (the file, the parsed model, the session), and that memory is never given back. So when the plugin loads the model, it takes the table out and keeps it once; for each text it turns only that text's words into numbers, exactly as the model does (each byte times its word's scale), and hands them to the rest of the model. The tokenizer finds its 580,000 merges by the words' numbers instead of keeping them as text, and the files' bytes are let go of as soon as they are read. The results are the same to the last bit; the memory needed while the model runs drops from about 870 to about 450 MB, and while it loads from about 1 GB to about 650 MB.

Both models are multilingual: the thematic one knows 51 languages, the contextual one more than 100. A question in one language finds notes written in another.

Both models are pinned to one version, run on your device, and your notes are never sent anywhere. A newer plugin version may come with a better thematic model; the settings then offer **Update the model**.

## For AI agents

GistWise also lets AI agents search your vault the way you do, reading only the part of a note they need instead of whole notes. Nothing to download and no internet needed: the tool comes inside the plugin.

1. Open **Settings → GistWise → AI agents** and choose **Connect an AI agent**. The plugin puts a small file, `gistwise.mjs`, into its own folder in the vault. It is updated together with the plugin. It needs [Node.js](https://nodejs.org) 20.16 or newer on the computer.
2. Choose **Add to CLAUDE.md** (Claude Code) or **Add to AGENTS.md** (Codex, Cursor and other agents). The plugin writes a short GistWise section at the top of the vault telling the agent how to search; the rest of the file stays as it is, and choosing it again updates the section.
3. For other agents and for apps that connect tools over MCP (Claude Desktop, Cursor), **Show the instructions and the MCP connection** opens both texts in a window, ready to copy into the app's settings.

These rows show only in the desktop app, where agents run. The tool reads your notes and never changes them. Once a model for search by meaning is downloaded, agents can search by meaning too (`--meaning`), with the contextual model when it is there. Details are in [`cli`](cli/README.md).

## Data and privacy

- No accounts, no telemetry, no access to the clipboard. The code is open, so anyone can check this.
- One network connection, and only when you ask for it: **Download the model** (or **Update the model**) for search by meaning fetches the model's files from huggingface.co. Nothing about you or your notes is sent. Without it, the plugin makes no network connections.
- The search index is kept in memory while Obsidian runs and is built again at start.
- Settings and search profiles are saved in the plugin's `data.json` in the vault. Recent searches, the chosen profile and the panel's place are kept on this device only, inside Obsidian, never in the vault's files.
- The plugin writes files only when you ask: in **AI agents**, `gistwise.mjs` in its own folder and the GistWise section in `CLAUDE.md` or `AGENTS.md` at the top of the vault; in **Search by meaning**, `meaning.bin` (thematic model) or the folder `meaning-precise` (contextual model, with the vectors of what it has read and, on computers, `ort.wasm` for the tool for agents) in its own folder. The thematic model's reading of your notes is kept in memory only.
- The tool for agents runs outside Obsidian, only when an agent starts it. It reads the notes of the vault and keeps its index outside the vault, in the computer's cache folder (`%LOCALAPPDATA%\gistwise` on Windows, `~/.cache/gistwise` elsewhere).

## Part of one family

Lucent Glass, Lucent Glass Studio, GistWise and Graph Color Legend are made by 4 Humans to work together. Each one works on its own; together they look and behave as one.

- **[Lucent Glass](https://community.obsidian.md/themes/lucent-glass)**, a glass theme for Obsidian. It styles the GistWise search panel and button, and the chosen line in Graph Color Legend glows like any other selected item.
- **[Lucent Glass Studio](https://community.obsidian.md/plugins/lucent-glass-studio)**, the settings of the theme: looks, glass, background, highlight. Its page *Where it glows* covers GistWise and Graph Color Legend too.
- **[GistWise](https://community.obsidian.md/plugins/gistwise)**, search for people and AI agents. On a phone with Lucent Glass, hold the search button to bring it above your note.
- **[Graph Color Legend](https://community.obsidian.md/plugins/graph-color-legend)**, the legend and control panel of your graph's colours.

Update them together: when a feature spans two of them, it needs the new version of both.

## License

[Apache License 2.0](LICENSE), © 2026 [4 Humans](https://4humans.io). See [NOTICE](NOTICE) for the software it includes and [THIRD-PARTY-LICENSES](THIRD-PARTY-LICENSES) for their licenses.
