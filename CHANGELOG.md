# Changelog

All notable changes to GistWise. Versions follow [Semantic Versioning](https://semver.org/).

## 1.6.5 (2026-12-16)

- **Family links.** In the README, [Lucent Glass](https://community.obsidian.md/themes/lucent-glass), [Lucent Glass Studio](https://community.obsidian.md/plugins/lucent-glass-studio) and [Graph Color Legend](https://community.obsidian.md/plugins/graph-color-legend) now open their pages in the Obsidian community catalog. Nothing else changed.

## 1.6.4 (2026-12-16)

- **One family.** The README says how GistWise works together with [Lucent Glass](https://community.obsidian.md/themes/lucent-glass), [Lucent Glass Studio](https://community.obsidian.md/plugins/lucent-glass-studio) and [Graph Color Legend](https://community.obsidian.md/plugins/graph-color-legend). The plugin itself is the same as in 1.6.2.

## 1.6.3 (2026-12-16)

- **One family.** The README now says how GistWise works together with [Lucent Glass](https://community.obsidian.md/themes/lucent-glass), [Lucent Glass Studio](https://community.obsidian.md/plugins/lucent-glass-studio) and [Graph Color Legend](https://community.obsidian.md/plugins/graph-color-legend). Nothing else changed.

## 1.6.2 (2026-12-16)

- **The panel fits near the bottom of the window.** On a computer, the open panel moves up when there is not enough room below, and its handle and field are never squeezed. Closed, it goes back to its place.
- **Drag it by any empty spot.** Hold the left mouse button on an empty part of the panel and move it. A click there without moving puts the cursor in the field. Moved up or down, the panel stays where you put it; moved only sideways, it keeps its height.
- **Holding the search button on a phone.** A second finger no longer interrupts a hold on the floating button.

## 1.6.1 (2026-12-14)

- The panel's shadow layer is made with Obsidian's own helper, as the community directory asks; nothing changes on screen.

## 1.6.0 (2026-12-14)

The search panel moves smoothly, stays out of the way on a computer and fits any phone screen.

- **A search button in every tab.** On a computer the panel no longer stands over your notes all the time. Every tab has a search button in its header; the field opens below the header and hides again with Esc, a click elsewhere or an opened note. The hotkey, the command and the ribbon icon open it as before.
- **Phones: one step at a time.** A tap on the magnifier gives the search field under the top bar, without the keyboard; a tap in the field opens the panel and the keyboard. A tap elsewhere goes one step back, and what you typed stays. On the graph, that tap only folds the search and does not touch the graph. The field is one rounded field with its two buttons inside it, as tall as the theme's own fields and as wide as the rest of the screen's parts.
- **The results fit the screen.** The list ends on a whole result, never on half of one, and leaves room for the keyboard, in portrait and landscape and on tablets. In the side panel on a phone, the list takes all the room but the preview's title and one line of text. The panel ends just above Obsidian's bottom bar, or above the keyboard. Long titles end with an ellipsis, and the score stays on the right.
- **Smooth motion.** The panel opens, grows and folds as one movement instead of appearing at once. Themes can set its timing; with "reduce motion" in the system it does not move.
- **The magnifier on a phone.** Hold it, and a ring fills before you can drag it; let go early, and the ring fades back. Holding it over text no longer selects the text. If a theme or another panel covers the magnifier, hold its place to bring it up.
- **Your theme, everywhere.** The panel is solid, without a blue tab, a colored bar on the chosen result or a focus ring of its own; the arrows are the theme's plain icons. Found words take the color of the theme's own search results. **Clear history** and **Remove model** are marked in the theme's warning color.
- **In the note.** The "1 of 2" bar stands in its own row above the text and no longer covers it; the text moves down and back smoothly, and a scrolled note keeps its place. Esc closes the bar even right after a click in the text. In a narrow window "No matches in this note" is shortened instead of cut off.
- On a phone the hint in the search field is short enough to fit.

## 1.5.1 (2026-12-06)

With a community theme, GistWise now looks like part of the theme. With Obsidian's own theme nothing changes.

- The back and forward arrows are the theme's plain icons, without red and green.
- The button that takes a step back is the theme's warning button.
- The panel and the magnifier button are solid, like the theme's own windows, without the glow.
- Marked words take the theme's highlight; query conditions and the profile chip look like the theme's tags.
- The plugin's description tells how it follows your theme.

## 1.5.0 (2026-12-06)

- **Colors of your theme.** The search panel, the side panel and the highlights in notes now take their colors from the Obsidian theme you use: the chosen result, the current match and the active buttons from its accent color, **Back** and **Forward** from its red and green, with no glow. The bright blue, red and green of 4 Humans stay only with Obsidian's own theme. Switch themes, and GistWise follows at once, in every window. The current match in a note now has the color of the selection in the panel; before, it was always blue.
- **Font size from the theme, or your own.** New setting under **Search panel**, on by default: the search panel, the side panel and the search window use the theme's text sizes, as before. Turn it off to choose the size yourself; smaller and larger text follows it.

## 1.4.1 (2026-12-05)

- The two models for search by meaning are now called by what they do: **Thematic** (before: Fast) finds notes on the same topic even when they use other words, reading each paragraph together with the note's title, aliases and tags; **Contextual** (before: Precise) reads each section whole, with its headings, and understands questions and whole phrases in their context. Only the names and descriptions change: the downloaded models and the chosen one stay as they are, and the tool for agents still takes `--model fast` and `--model precise`.

## 1.4.0 (2026-12-05)

- Search by words understands word forms in 15 languages: Czech, Danish, Dutch, English, Finnish, French, German, Italian, Norwegian, Polish, Portuguese, Russian, Spanish, Swedish and Turkish ("Häuser" finds "Haus", "kitapları" finds "kitap"). Before, only English and Russian. GistWise tells the language of each paragraph by its most common words, and a query is understood by the rules of every language in the vault. Words typed without accents are found too: "gozler" finds "gözler". The rules are the [Snowball](https://snowballstem.org) stemmers (BSD-3-Clause).
- Chinese and Japanese text is split into words, so a word inside a long sentence is found. Korean words are found without their particles: "고양이가" finds "고양이".
- On phones the folded search panel, the magnifier, now waits at the bottom center of the screen, just above Obsidian's bottom bar, where the thumb reaches it. A magnifier you have moved stays where you put it; **Put the search panel back** in the settings brings it to the new place.

## 1.3.2 (2026-12-05)

- GistWise is now under the Apache License 2.0 (it was MIT up to 1.3.1). The `NOTICE` file names who made it and the software it includes.
- The settings end with **About**: the version of GistWise and who made it, with a link to [4humans.io](https://4humans.io).

## 1.3.1 (2026-12-05)

- `main.js` is under 5 MB again (about 4.2 MB instead of 6), so Obsidian Sync Standard syncs it too. ONNX Runtime's WebAssembly inside it is packed with Brotli instead of deflate and unpacked by the [brotli](https://github.com/devongovett/brotli.js) decoder (MIT, plain JavaScript).
- The precise model starts sooner, and Obsidian does not stop while it does: the WebAssembly is unpacked in the model's own worker, without a second copy in memory.

## 1.3.0 (2026-12-05)

- A second, more precise model for search by meaning: [bekko-embedding-v1-a8m](https://huggingface.co/hotchpotch/bekko-embedding-v1-a8m) (MIT), a small transformer that understands questions and whole phrases better. It reads each section whole, with its headings. Like the fast one, it is multilingual: it knows more than 100 languages. **Settings → Search by meaning → Model** chooses between **Fast** (as before) and **Precise**; the choice is kept on the device. The precise model is downloaded once from Hugging Face (165 MB) and runs on the device in a worker of its own, so Obsidian stays responsive. Its first reading of the notes takes a few minutes (about 3 on a laptop for 12,000 paragraphs); a message says how long and another says when it is done. What it has read is kept in its folder, so later only new and changed notes are read.
- To run the precise model, the plugin carries ONNX Runtime for the web (MIT): `main.js` grows to about 5.7 MB.
- With the fast model, search by meaning and by words now rank together: a result found both ways stands first, one found only by words is not lost, and the line above the results says so. The precise model ranks by meaning alone, so results stand in the order of their percent.
- A part of a note is read with what the note is about: its title, aliases, tags and a `description` or `summary` property. Very short parts (a few words) count a little less, so they no longer push out real answers.
- An index note and its continuations ("… — index", "… 2") holding the same section are shown once, with "same in N more notes".
- Files and folders in **Obsidian → Settings → Files and links → Excluded files** are left out of the search, in the plugin and in the tool for agents.
- Tool for agents: `vaults add NAME FOLDER` remembers vaults by name, so `--vault work` is enough; `--model fast|precise|<file>` chooses the model for `--meaning`, by default the precise one when it is downloaded; the first line of an answer says whether the index is up to date; on Windows a `gistwise.cmd` starter sits next to `gistwise.mjs`.
- The instructions for agents say when to search with GistWise and when to open the vault's own map or index note first.
- The plugin speaks 12 more languages, following the language of Obsidian: Chinese (Simplified and Traditional), French, German, Italian, Japanese, Korean, Polish, Portuguese, Spanish, Turkish and Ukrainian, besides English and Russian. The instructions it writes for AI agents stay in English for these languages.
- Search by meaning on phones: the model is downloaded in pieces of 8 MB. Before, downloading it in one piece could make Obsidian on a phone stop responding or close. If Obsidian on a phone closes while the precise model loads (out of memory), it is not loaded again by itself at the next start, and a message says why.
- The precise model needs far less memory: its word table is kept in one compact copy outside ONNX Runtime, its tokenizer keeps only what encoding needs, and the files' bytes are let go of as soon as they are read. About 450 MB while it runs instead of about 870, at most about 650 MB while it loads instead of about 1 GB, with the same results.
- The search panel on phones too: across the screen under Obsidian's top bar. Folded, it is a magnifier in the top left corner (hold it for a moment to drag it anywhere, the first fold says so once; **Put the search panel back** in the settings returns it), and a tap opens it again with the same query and results; its results end above the on-screen keyboard. **Settings → Search panel** switches it off, and then the search opens in a window as before.
- The folded panel is a smaller round button with a plain magnifier.
- The history keeps a search also when no result was opened: when its results stayed on screen for a moment, or the panel was folded or closed. Typing on refines the kept query instead of adding the pieces typed on the way.
- **Clear history** has an eraser icon, so it no longer looks like "open the history".
- The profile chip in the search field keeps its name on narrow screens instead of shrinking to its first letter.

## 1.2.0 (2026-11-28)

- Search by meaning, optional: finds notes that say the same in other words, also across English and Russian, with how close each result is in percent. The **By meaning** button next to the result views first opens a window with what the model is, its size and a **Download** button (also in **Settings → Search by meaning**); the model is fetched once from Hugging Face (111 MB) and about 28 MB stay in the plugin's folder. After that the button switches search by meaning on and off. The model runs on the device, on computers and phones; notes are never sent anywhere. **Remove the model** deletes it.
- With search by meaning on, a result with every word of the query stays near the top, and conditions (`path:`, `tag:`, `[property]`, `-word`, `OR`) work as usual.
- The command line tool and its MCP server search by meaning with `--meaning` (`meaning: true`), using the model the plugin downloaded.

## 1.1.0 (2026-11-28)

- `OR` and brackets, as in Obsidian's own search: `collar OR tracker`, `(path:Work OR path:Science) plan`. Words side by side bind before `OR`, a minus before a bracket leaves the whole group out: `-(old plan)`. A note found by several alternatives is one result and stands higher.
- Query builder: **Or** and **Brackets** buttons. With `OR` or brackets in the query, every word shows as a chip, `OR` stands between the alternatives and a group has a frame that can be turned around or taken out at once.
- The command line tool, its MCP server and the instructions for AI agents know `OR` and brackets.
- Values with brackets are written in quotes by the builder (`file:"Plan (1)"`); a closing bracket with no group open stays part of a name, so `file:Plan(1)` works as before.
- A condition with a word left out, such as `path:Projects -collar`, now leaves out the notes with that word; before, the word was passed over when no other word was searched for.

## 1.0.1 (2026-11-28)

- AI agents: **Show the instructions and the MCP connection** opens both texts in a window, ready to copy. The plugin no longer touches the clipboard.
- The command line tool is no longer attached to releases as a separate file: it comes inside the plugin, and **Connect an AI agent** puts it in place.

## 1.0.0 (2026-11-28)

First stable version: everything planned for 1.0 is in.

- Needs Obsidian 1.13 or newer. The settings are declared, so they show up in the app's settings search; the older hand-built settings tab is gone.
- Query builder: buttons add a folder, tag, property (with its values), note name, a note the results link to, a phrase or a word to leave out, chosen from lists of what the vault holds. The conditions in the query show as chips: a click turns one around, the cross takes it out.
- A minus before any condition leaves it out: `-path:Archive`, `-tag:#old`, `-[status:done]`, `-file:draft`, `-link:Note`. A condition with a minus alone is a search too (all notes outside the archive).
- `link:Note` finds the notes that link to a note, in the text or in properties.
- Quotes allow spaces in a condition: `path:"My projects"`.
- The icons above the results move under the view switch together when the side panel is narrow.
- Connect an AI agent from the settings (desktop): the plugin puts its command line tool into its own folder, with no download, and keeps it at the plugin's version. One more click writes a GistWise section into CLAUDE.md or AGENTS.md, or copies the instructions or the MCP connection.
- The command line tool finds the vault it sits in, follows a renamed config folder and skips hidden folders. Its MCP server is now built in, with no outside libraries. It needs Node.js 20.16 or newer.
- A search by a condition alone, such as a tag or a property, in a note that opens with a heading points to that first section instead of an empty line range.
- The command line tool and the MCP server know the new conditions; their saved index is rebuilt once.
- Releases are built and signed by GitHub Actions.
- The README explains installing, the query syntax, and what GistWise keeps where.

## 0.6.0 (2026-11-28)

- Search in the right side panel: the list stays while notes open, the chosen result is shown below it as in reading view, with the words marked.
- A button moves the search from the top panel to the side panel, with the query.
- Ctrl+hover over a result shows Obsidian's page preview.

## 0.5.0 (2026-11-28)

- Search profiles: folders to look in or to leave out, tags, view, typos, weights and a limit, saved under a name.
- The profile shows in the field; Alt+1…9 switch profiles; "N more in the whole vault" when a profile hides results.
- The command line tool takes `--profile` and lists profiles.

## 0.4.0 (2026-11-28)

- The found words stay marked in the opened note, in any form, until Esc or a new search; F3 and Shift+F3 step through them, a bar shows "3 of 12".

## 0.3.0 (2026-11-27)

- The search panel stays on screen at the top center; it can be dragged anywhere and folded into a round button.
- History of searches with back and forward, recent searches while the field is empty.

## 0.2.1 (2026-11-27)

- One word typed in the wrong keyboard layout among right ones is fixed on its own.

## 0.2.0 (2026-11-27)

- Command line tool for AI agents: search, read one section, vault outline, answers within a token budget, without Obsidian running. Optional MCP server.

## 0.1.0 (2026-11-27)

- Search engine: word forms in English and Russian, typos, the wrong keyboard layout, results by note, section or block, weights by field, a reason for every match.
