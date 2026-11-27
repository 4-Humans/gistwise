import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiskVault, noteFromText, searchAnswer, readAnswer, outlineAnswer, profilesAnswer, estimateTokens } from "./agent.bundle.mjs";

// Properties, aliases and tags read straight from the file.
const n = noteFromText("Проекты/Ошейник.md", "---\naliases: [Collar]\ntags:\n  - pets\nstatus: draft\ndate: 2026-11-27\n---\n# Ошейник\nТекст #gps и `#нет` тут.\n```\n#код\n```\n");
assert.deepEqual(n.aliases, ["Collar"]);
assert.deepEqual(n.tags.sort(), ["gps", "pets"]);
assert.deepEqual(n.props.status, ["draft"]);
assert.deepEqual(n.props.date, ["2026-11-27"]);
assert.equal(n.title, "Ошейник");
assert.deepEqual(noteFromText("a.md", "---\n: broken: [\n---\ntext").props, {});

const root = mkdtempSync(join(tmpdir(), "gw-"));
mkdirSync(join(root, "wiki"));
mkdirSync(join(root, ".obsidian"));
writeFileSync(join(root, ".obsidian", "skip.md"), "ошейник");
const long = Array.from({ length: 200 }, (_, i) => `Строка ${i} про ошейники и трекер GPS для собак.`).join("\n");
writeFileSync(join(root, "wiki", "Ошейник.md"), `# Ошейник\nВступление.\n## Версии\nv1 без трекера, v2 с GPS.\n### Цены\nv2 стоит $189.\n## Длинный раздел\n${long}\n## Конец\nвсё`);
writeFileSync(join(root, "wiki", "Кошки.md"), "# Кошки\nПро кошек.");
writeFileSync(join(root, "Главная.md"), "Ссылки на [[Ошейник]].");

process.env.GISTWISE_CACHE = mkdtempSync(join(tmpdir(), "gwc-"));
const v = new DiskVault(root, 0);
v.refresh(true);
assert.equal(v.notes.size, 3, "config folder is skipped");

// Search stays within its budget and says how to get more.
let s = searchAnswer(v, { query: "ошейник", budget: 200 });
assert.ok(estimateTokens(s) <= 230, `budget kept: ${estimateTokens(s)}`);
assert.match(s, /found \(sections\)/);
s = searchAnswer(v, { query: "ошейник gps", text: true, budget: 300 });
assert.ok(estimateTokens(s) <= 330);
assert.match(s, /…cut; read wiki\/Ошейник\.md from L\d+|More: offset=/);
assert.match(searchAnswer(v, { query: "жираф" }), /^Nothing found/);

// Reading a section takes its subsections and stops at the next heading of its level.
let r = readAnswer(v, { path: "Ошейник", heading: "версии" });
assert.match(r, /^wiki\/Ошейник\.md L3-6/);
assert.match(r, /\$189/);
assert.doesNotMatch(r, /Длинный/);
r = readAnswer(v, { path: "wiki/Ошейник.md", heading: "длинный", budget: 200 });
assert.match(r, /continue with from=\d+/);
assert.match(readAnswer(v, { path: "Ошейник", heading: "нет такого" }), /Headings:/);
assert.match(readAnswer(v, { path: "Жираф" }), /^No such note/);
assert.match(readAnswer(v, { path: "Ошейник", from: 4, to: 4 }), /L4\nv1 без трекера/);

// Outline: folders with sizes, a note's headings.
let o = outlineAnswer(v, {});
assert.match(o, /^Vault: 3 notes/);
assert.match(o, /wiki\/ 2 notes/);
o = outlineAnswer(v, { path: "wiki/Ошейник.md" });
assert.match(o, /  ## Версии L3-6/);
assert.match(o, /    ### Цены L5-6/);

// Changes on disk are picked up.
writeFileSync(join(root, "wiki", "Кошки.md"), "# Кошки\nКошка носит ошейник.");
utimesSync(join(root, "wiki", "Кошки.md"), new Date(), new Date(Date.now() + 5000));
assert.match(searchAnswer(v, { query: "кошка ошейник" }), /Кошки\.md/);

// The saved index loads and stays in step with the disk.
v.save();
const w = new DiskVault(root, 0);
assert.equal(w.load(), true);
assert.equal(w.notes.size, 3);
assert.equal(w.refresh(true), 0, "nothing changed since the save");
assert.equal(searchAnswer(w, { query: "кошка ошейник" }), searchAnswer(v, { query: "кошка ошейник" }));
writeFileSync(join(root, "wiki", "Новая.md"), "# Новая\nПро жирафа.");
assert.equal(w.refresh(true), 1);
assert.match(searchAnswer(w, { query: "жираф" }), /Новая\.md/);
assert.equal(new DiskVault(root, 0, null).load(), false, "no cache when turned off");

// Profiles made in the plugin: the agent lists them and searches in one.
assert.match(profilesAnswer(w), /^No search profiles/);
mkdirSync(join(root, ".obsidian", "plugins", "gistwise"), { recursive: true });
writeFileSync(
	join(root, ".obsidian", "plugins", "gistwise", "data.json"),
	JSON.stringify({ profiles: [{ id: "p1", name: "Вики", scope: "only", folders: ["wiki"] }, { id: "p2", name: "Без вики", scope: "except", folders: ["wiki"] }] }),
);
const pv = new DiskVault(root, 0);
pv.refresh(true);
assert.match(profilesAnswer(pv), /- Вики: only wiki\n- Без вики: all but wiki/);
assert.match(searchAnswer(pv, { query: "ошейник", profile: "вики" }), /wiki\/Ошейник\.md/);
assert.doesNotMatch(searchAnswer(pv, { query: "ошейник", profile: "вики" }), /Главная\.md/);
const outside = searchAnswer(pv, { query: "ошейник", profile: "Без вики" });
assert.match(outside, /Главная\.md/);
assert.doesNotMatch(outside, /wiki\//);
assert.match(searchAnswer(pv, { query: "ошейник", profile: "нет такого" }), /^No profile "нет такого"\. Profiles/);

console.log("agent: ok");
