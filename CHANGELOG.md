# Changelog

All notable changes to GistWise. Versions follow [Semantic Versioning](https://semver.org/).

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
