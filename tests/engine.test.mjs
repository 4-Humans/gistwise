import assert from "node:assert/strict";
import { Engine, parseNote, editDistance, hitRanges } from "./engine.bundle.mjs";

const e = new Engine();
const note = (path, content, extra = {}) =>
	e.addNote({ path, title: path.split("/").pop().replace(/\.md$/, ""), aliases: [], tags: [], props: {}, content, ...extra });

note("Проекты/Nimbus.md", [
	"---",
	"статус: в работе",
	"---",
	"# Nimbus",
	"Переводчик для питомцев.",
	"",
	"## Ошейник",
	"Умный ошейник слушает лай и шлёт отрывки на сервер.",
	"- Версия 1 без трекера",
	"- Версия 2 с GPS",
	"",
	"## Камера",
	"Своя камера в доме.",
].join("\n"), { tags: ["#nimbus", "#4humans/pets"], props: { статус: ["в работе"] }, aliases: ["Переводчик для питомцев"] });
note("Проекты/WellBe.md", "# WellBe\nПитание и сон.\n\n## Еда\nВвод съеденного свободным текстом.", { tags: ["#wellbe"] });
note("Заметки/Собаки.md", "Про ошейники для собак написано в карточке.\n\nСобака лает, когда скучно.");
note("Заметки/Search.md", "Notes about searching and indexes.\n\nThe search engine ranks notes.");

// Parsing: properties skipped, sections and blocks with lines.
const parsed = parseNote("---\na: 1\n---\nintro\n\n# H1\ntext\n- one\n- two\n```\ncode\n```", "T");
assert.deepEqual(parsed.sections.map((s) => [s.heading, s.level, s.startLine]), [["T", 0, 3], ["H1", 1, 5]]);
assert.deepEqual(parsed.blocks.map((b) => [b.kind, b.startLine, b.endLine]), [["text", 3, 3], ["heading", 5, 5], ["text", 6, 6], ["text", 7, 7], ["text", 8, 8], ["code", 9, 11]]);

// Word forms: "ошейниками" finds "ошейник" and "ошейники".
let r = e.search("ошейниками");
assert.deepEqual(r.results.map((x) => x.path).sort(), ["Заметки/Собаки.md", "Проекты/Nimbus.md"]);
const why = r.results.find((x) => x.path === "Проекты/Nimbus.md").why[0];
assert.equal(why.kind, "form");
assert.ok(why.fields.includes("heading") && why.fields.includes("body"));

// A heading weighs more than plain text.
assert.equal(r.results[0].path, "Проекты/Nimbus.md");

// "е" and "ё": "шлет" finds "шлёт".
assert.equal(e.search("шлет").results[0]?.path, "Проекты/Nimbus.md");

// Typos.
r = e.search("ошейнек ");
assert.ok(r.results.length > 0);
assert.equal(r.results[0].why[0].kind, "typo");

// Wrong layout.
r = e.search("jitqybr");
assert.equal(r.layoutQuery, "ошейник");
assert.ok(r.results.length > 0);

// Typing: the last word may be unfinished.
r = e.search("ошей");
assert.ok(r.results.some((x) => x.path === "Проекты/Nimbus.md"));
assert.equal(e.search("ошей ").results.length, 0);

// All words must be found; when none has all, the best partial matches come with what is missing.
assert.deepEqual(e.search("ошейник камера").results.map((x) => x.path), ["Проекты/Nimbus.md"]);
r = e.search("ошейник питание ");
assert.equal(r.partial, true);
assert.ok(r.results.every((x) => x.missing.length === 1));

// Sections and blocks.
r = e.search("камера", { granularity: "section" });
assert.equal(r.results[0].heading, "Камера");
assert.deepEqual([r.results[0].startLine, r.results[0].endLine], [11, 12]);
r = e.search("gps", { granularity: "block" });
assert.equal(r.results[0].startLine, 9);
assert.equal(r.results[0].snippets[0].line, 9);
assert.ok(r.results[0].tokens < 10);

// Snippets mark the found words.
r = e.search("лай ");
const hits = r.results[0].snippets[0].parts.filter((p) => p.hit).map((p) => p.text);
assert.ok(hits.includes("лай"), JSON.stringify(r.results[0].snippets));

// Operators.
assert.deepEqual(e.search("ошейник -собак").results.map((x) => x.path), ["Проекты/Nimbus.md"]);
assert.deepEqual(e.search("path:заметки ошейник").results.map((x) => x.path), ["Заметки/Собаки.md"]);
assert.deepEqual(e.search("tag:4humans").results.map((x) => x.path), ["Проекты/Nimbus.md"]);
// A filter alone, in a note that opens with a heading: the result is that first section, never an empty range.
{
	const r = e.search("[статус:в работе]", { granularity: "section" }).results[0];
	assert.equal(r.path, "Проекты/Nimbus.md");
	assert.deepEqual([r.heading, r.startLine, r.endLine], ["Nimbus", 3, 5]);
}
assert.deepEqual(e.search("[статус:работе]").results.map((x) => x.path), ["Проекты/Nimbus.md"]);
assert.deepEqual(e.search('"умный ошейник"').results.map((x) => x.path), ["Проекты/Nimbus.md"]);
assert.equal(e.search('"ошейник умный"').results.length, 0);
assert.equal(e.search("file:wellbe").results[0].path, "Проекты/WellBe.md");
assert.equal(e.search("ошейник", { exclude: ["заметки"] }).results.length, 1);

// Aliases and the title.
assert.equal(e.search("переводчик питомцев").results[0].path, "Проекты/Nimbus.md");

// English word forms.
assert.equal(e.search("searches ").results[0].path, "Заметки/Search.md");

// Updates and removal keep the index clean.
const words = e.wordCount;
note("Заметки/Новая.md", "уникальноеслово");
assert.equal(e.search("уникальноеслово").results.length, 1);
e.removeNote("Заметки/Новая.md");
assert.equal(e.search("уникальноеслово").results.length, 0);
assert.equal(e.wordCount, words);
assert.equal(e.noteCount, 4);

assert.equal(editDistance("ошейник", "ошейнек", 2), 1);
assert.equal(editDistance("кот", "собака", 1), 2);
console.log("engine: ok");

// The index saved as data and loaded back answers the same way.
{
	const a = new Engine();
	a.addNote({ path: "x/Ошейник.md", title: "Ошейник", aliases: ["Collar"], tags: ["pets"], props: { status: ["draft"] }, content: "# Ошейник\nТрекер GPS.\n## Цены\nv2 стоит $189." });
	a.addNote({ path: "Кошки.md", title: "Кошки", aliases: [], tags: [], props: {}, content: "Кошка носит ошейник." });
	const b = new Engine();
	assert.equal(b.importState(JSON.parse(JSON.stringify(a.exportState()))), true);
	assert.equal(b.importState({ v: 999 }), false);
	assert.ok(b.importState(a.exportState()));
	for (const [q, g] of [["ошейники", "note"], ["collar", "section"], ["цены", "block"], ["tag:pets трекер", "note"], ["[status:draft]", "note"], ["ошейнек", "note"]]) {
		assert.deepEqual(b.search(q, { granularity: g }).results, a.search(q, { granularity: g }).results, q);
	}
	b.removeNote("Кошки.md");
	b.addNote({ path: "Собаки.md", title: "Собаки", aliases: [], tags: [], props: {}, content: "Собака без ошейника." });
	assert.deepEqual(b.search("ошейник").results.map((r) => r.path).sort(), ["x/Ошейник.md", "Собаки.md"].sort());
}
console.log("engine state: ok");

// A word typed in the wrong layout among right ones is fixed on its own.
{
	const e = new Engine();
	e.addNote({ path: "Ошейник.md", title: "Ошейник", aliases: [], tags: [], props: {}, content: "Ошейник с трекером GPS и Wi-Fi." });
	e.addNote({ path: "Кошки.md", title: "Кошки", aliases: [], tags: [], props: {}, content: "Ошейник без трекера." });
	const r = e.search("ошейник ПЗЫ");
	assert.equal(r.layoutQuery, "ошейник GPS");
	assert.equal(r.partial, false);
	assert.deepEqual(r.results.map((x) => x.path), ["Ошейник.md"]);
	assert.equal(e.search("ошейник ПЗЫ", { layout: false }).layoutQuery, null);
	assert.equal(e.search("jitqybr gps").layoutQuery, "ошейник gps");
}
console.log("layout by word: ok");

// Marks in the opened note: every form of the found words, other words left alone.
{
	const e = new Engine();
	const content = "Ошейник светится. У ошейника два режима, ошейнику нужен заряд. Ошибка в ошейнике.";
	e.addNote({ path: "a.md", title: "a", aliases: [], tags: [], props: {}, content });
	const r = e.search("ошейник").results[0];
	assert.ok(r.keys.length > 0);
	const marked = hitRanges(content, new Set(r.keys)).map((h) => content.slice(h.start, h.end));
	assert.deepEqual(marked, ["Ошейник", "ошейника", "ошейнику", "ошейнике"]);
	assert.deepEqual(hitRanges(content, new Set()), []);
}
console.log("note marks: ok");
{
	const { bodyStart } = await import("./engine.bundle.mjs");
	const t = "---\nsources: ошейник\n---\nТекст про ошейник.";
	assert.equal(t.slice(bodyStart(t)), "Текст про ошейник.");
	assert.equal(bodyStart("Без свойств"), 0);
	assert.equal(bodyStart("---\nне закрыто"), 0);
}

// Profiles narrow the search: only some folders, only some tags (nested tags count).
{
	const only = e.search("ошейник", { include: ["проекты"] }).results.map((r) => r.path);
	assert.ok(only.length > 0 && only.every((x) => x.startsWith("Проекты/")), "only in the folder");
	const tagged = e.search("ошейник", { tags: ["4humans"] }).results.map((r) => r.path);
	assert.deepEqual(tagged, ["Проекты/Nimbus.md"], "nested tag #4humans/pets counts");
	assert.equal(e.search("ошейник", { tags: ["wellbe"] }).total, 0);
	const both = e.search("ошейник", { include: ["заметки"] }).results.map((r) => r.path);
	assert.deepEqual(both, ["Заметки/Собаки.md"]);
	console.log("engine: profiles filter ok");
}

console.log("properties skipped: ok");

// 0.7.0: operators with a minus leave notes out; a minus filter alone lists the rest.
{
	const all = e.search("ошейник").results.map((r) => r.path);
	const notProj = e.search("ошейник -path:Проекты").results.map((r) => r.path);
	assert.ok(notProj.length > 0 && notProj.length < all.length && notProj.every((x) => !x.startsWith("Проекты/")), "-path:");
	const notTag = e.search("ошейник -tag:#4humans").results.map((r) => r.path);
	assert.ok(!notTag.includes("Проекты/Nimbus.md"), "-tag: with nested tags");
	assert.ok(e.search("-path:Проекты").total > 0, "a minus filter alone is a search");
	assert.equal(e.search("-ошейник").total, 0, "a minus word alone is not");
	console.log("engine: minus operators ok");
}

// link: notes that link to a note, in the text or in properties, by its name without folders.
{
	const { Engine: E, parseQuery: pq } = await import("./engine.bundle.mjs");
	const x = new E();
	x.addNote({ path: "a/Один.md", title: "Один", aliases: [], tags: [], props: {}, content: "Про ошейник, см. [[Проекты/Nimbus#План|план]]." });
	x.addNote({ path: "b/Два.md", title: "Два", aliases: [], tags: [], props: {}, content: "---\nrelated: \"[[Рассвет]]\"\n---\nОшейник и [текст](Мои%20заметки/Nimbus.md)." });
	x.addNote({ path: "c/Три.md", title: "Три", aliases: [], tags: [], props: {}, content: "Ошейник без ссылок." });
	const paths = (q) => x.search(q).results.map((r) => r.path).sort();
	assert.deepEqual(paths("ошейник link:Nimbus"), ["a/Один.md", "b/Два.md"]);
	assert.deepEqual(paths("link:Рассвет"), ["b/Два.md"]);
	assert.deepEqual(paths('link:"[[Nimbus]]"'), ["a/Один.md", "b/Два.md"]);
	assert.deepEqual(paths("ошейник -link:nimbus"), ["c/Три.md"]);
	assert.deepEqual(pq("link:wiki/ideas/Nimbus").links, ["nimbus"]);
	// The saved index keeps the links.
	const y = new E();
	assert.ok(y.importState(JSON.parse(JSON.stringify(x.exportState()))));
	assert.deepEqual(y.search("link:Рассвет").results.map((r) => r.path), ["b/Два.md"]);
	console.log("engine: link: ok");
}

// 1.1.0: OR and brackets. Each alternative is searched, a part found by several stands once and higher.
{
	const paths = (q, o) => e.search(q, o).results.map((r) => r.path).sort();
	assert.deepEqual(paths("камера OR питание"), ["Проекты/Nimbus.md", "Проекты/WellBe.md"]);
	assert.equal(e.search("камера OR питание").total, 2);
	assert.deepEqual(paths("(камера OR питание) path:Проекты"), ["Проекты/Nimbus.md", "Проекты/WellBe.md"]);
	assert.deepEqual(paths("(камера OR лает) -path:Проекты"), ["Заметки/Собаки.md"]);
	assert.deepEqual(paths("tag:#wellbe OR search"), ["Заметки/Search.md", "Проекты/WellBe.md"], "a condition alone and words, side by side");
	assert.deepEqual(paths("-(ошейник OR камера) path:Проекты"), ["Проекты/WellBe.md"], "a group left out");
	assert.deepEqual(paths("ошейник -(path:Проекты tag:#nimbus)"), ["Заметки/Собаки.md"], "both conditions must hold to leave a note out");
	// Found by both alternatives: one result, scored higher than by either alone.
	const both = e.search("ошейник OR камера");
	assert.equal(both.results.filter((r) => r.path === "Проекты/Nimbus.md").length, 1);
	assert.equal(both.results[0].path, "Проекты/Nimbus.md");
	const alone = e.search("ошейник").results.find((r) => r.path === "Проекты/Nimbus.md").score;
	assert.ok(both.results[0].score > alone);
	assert.ok(both.results[0].why.some((w) => w.term === "камера") && both.results[0].why.some((w) => w.term === "ошейник"), "why tells both");
	// Sections: each alternative finds its own section.
	const secs = e.search("gps OR камера", { granularity: "section" }).results.filter((r) => r.path === "Проекты/Nimbus.md").map((r) => r.heading).sort();
	assert.deepEqual(secs, ["Ошейник", "Камера"].sort());
	// An alternative with every word beats ones with some: partial results only when nothing has all words.
	const part = e.search("камера дом OR питание кошка");
	assert.equal(part.partial, false);
	assert.deepEqual(part.results.map((r) => r.path), ["Проекты/Nimbus.md"]);
	assert.equal(e.search("камера кошка OR питание кошка").partial, true);
	// The limit and the total count every alternative.
	assert.equal(e.search("ошейник OR камера OR питание OR search", { limit: 2 }).results.length, 2);
	assert.equal(e.search("ошейник OR камера OR питание OR search", { limit: 2 }).total, 4);
	// The wrong layout still works inside an alternative.
	assert.ok(paths("jitqybr OR питание").includes("Проекты/WellBe.md"));
	// A condition with a word left out: the word counts (it was passed over before 1.1.0).
	assert.deepEqual(paths("path:Проекты -ошейник"), ["Проекты/WellBe.md"]);
	console.log("engine 1.1.0: OR ok");
}

// The same section of an index note and its continuation is shown once, but only in the same folder.
{
	const { mergeRepeats } = await import("./engine.bundle.mjs");
	const r = (path, heading) => ({ path, title: path.split("/").pop().replace(/\.md$/, ""), heading });
	const out = mergeRepeats([r("Инструменты/Указатель.md", "3D"), r("Инструменты/Указатель 2.md", "3D"), r("Работа/План.md", "Итоги"), r("Дом/План.md", "Итоги")], "section");
	assert.deepEqual(out.map((x) => x.path), ["Инструменты/Указатель.md", "Работа/План.md", "Дом/План.md"]);
	assert.deepEqual(out[0].alsoIn, ["Инструменты/Указатель 2.md"]);
	console.log("engine 1.3.0: repeats ok");
}

// 1.4.0: word forms in the languages of the vault, and words inside Chinese and Japanese sentences.
{
	const m = new Engine();
	const add = (path, content) => m.addNote({ path, title: path.replace(/\.md$/, ""), aliases: [], tags: [], props: {}, content });
	add("Haus.md", "Die Häuser in der Stadt sind alt und wir haben sie nicht gesehen.");
	add("Maison.md", "Les étudiantes sont dans la bibliothèque avec leurs notes.");
	add("Kitap.md", "Bu kitapları çok seviyorum ve gözlerim için bir gözlük aldım.");
	add("Casa.md", "Las canciones de la noche son para los niños y el perro.");
	add("House.md", "The houses on the hill are old and the paths are long.");
	add("Hozon.md", "このメモは保管庫に保存されています。");
	add("Biji.md", "我在笔记里搜索想法。");
	add("Bogwanso.md", "자료는 보관소에서 찾을 수 있습니다.");
	add("Goz.md", "Bu gözler çok güzel ve bir de kedi var.");
	add("Goyangi.md", "우리 고양이가 창가에서 잡니다.");
	const found = (q) => m.search(q, { fuzzy: false, layout: false }).results.map((x) => x.path);
	assert.deepEqual(found("Haus"), ["Haus.md"]);
	assert.deepEqual(found("étudiant"), ["Maison.md"]);
	assert.deepEqual(found("etudiant"), ["Maison.md"]);
	assert.deepEqual(found("kitap"), ["Kitap.md"]);
	assert.deepEqual(found("canción"), ["Casa.md"]);
	assert.deepEqual(found("cancion"), ["Casa.md"]);
	assert.deepEqual(found("house"), ["House.md"]);
	assert.deepEqual(found("保管庫"), ["Hozon.md"]);
	assert.deepEqual(found("笔记"), ["Biji.md"]);
	assert.deepEqual(found("보관소"), ["Bogwanso.md"]);
	// "gözlerim" in Kitap.md is a form of the same word.
	assert.deepEqual(found("gozler"), ["Goz.md", "Kitap.md"]);
	assert.deepEqual(found("고양이"), ["Goyangi.md"]);
	// The found words are marked where they stand, in their own form.
	const hit = m.search("Haus", { fuzzy: false, layout: false }).results[0];
	assert.ok(hit.snippets[0].parts.some((p) => p.hit && p.text === "Häuser"), JSON.stringify(hit.snippets[0].parts));
	assert.deepEqual(hitRanges("Die Häuser sind alt und wir haben sie nicht gesehen.", new Set(hit.keys)), [{ start: 4, end: 10 }]);
	// The index saved and read again keeps each block's language.
	const copy = new Engine();
	assert.ok(copy.importState(JSON.parse(JSON.stringify(m.exportState()))));
	assert.deepEqual(copy.search("kitap", { fuzzy: false, layout: false }).results.map((x) => x.path), ["Kitap.md"]);
	console.log("engine 1.4.0: languages ok");
}
