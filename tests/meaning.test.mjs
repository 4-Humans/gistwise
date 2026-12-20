import assert from "node:assert/strict";
import { Engine, StaticModel, WordPiece, buildMeaningFile, readMeaningFile, meaningPercent, MEANING_MIN, VectorCache, textKey, quantize } from "./engine.bundle.mjs";

// Word pieces: lower case, accents off, punctuation apart, ## for the rest of a word, unknown words left out.
const vocab = ["[PAD]", "[UNK]", "[CLS]", "собака", "лает", "##ет", "ла", ",", "!", "cafe", "dog", "##s", "e"];
const wp = new WordPiece(vocab);
assert.deepEqual(wp.encode("Собака, лает!"), [3, 7, 4, 8]);
assert.deepEqual(wp.encode("Café dogs"), [9, 10, 11]);
assert.deepEqual(wp.encode("кошка"), []);
assert.deepEqual(wp.encode("лаbет"), [], "a word with an unknown piece is unknown as a whole");

// The model file: built from an int8 ONNX file and its tokenizer.json, read back the same.
function varint(n) {
	const out = [];
	while (n >= 128) {
		out.push((n % 128) | 128);
		n = Math.floor(n / 128);
	}
	out.push(n);
	return out;
}
const field = (num, wire, bytes) => [...varint(num * 8 + wire), ...(wire === 2 ? varint(bytes.length) : []), ...bytes];
const str = (s) => [...new TextEncoder().encode(s)];
function tensor(name, dims, type, raw) {
	return [...field(1, 2, dims.flatMap(varint)), ...field(2, 0, varint(type)), ...field(8, 2, str(name)), ...field(9, 2, raw)];
}
const rows = vocab.length;
const width = 6;
const q = [];
for (let i = 0; i < rows; i++) for (let d = 0; d < width; d++) q.push((128 + i * 3 - d * 7 + 256) % 256);
const graph = [
	...field(1, 2, str("node-to-skip")),
	...field(5, 2, tensor("embedding.weight_quantized", [rows, width], 2, q)),
	...field(5, 2, tensor("embedding.weight_scale", [], 1, [0, 0, 128, 63])),
	...field(5, 2, tensor("embedding.weight_zero_point", [], 2, [128])),
];
const onnx = new Uint8Array([...field(1, 0, varint(8)), ...field(7, 2, graph)]);
const tokenizer = JSON.stringify({ model: { type: "WordPiece", vocab: Object.fromEntries(vocab.map((p, i) => [p, i])) } });
const file = buildMeaningFile(onnx, tokenizer, 4);
const back = readMeaningFile(file);
assert.equal(back.dims, 4);
assert.deepEqual(back.vocab, vocab);
for (let i = 0; i < rows; i++) for (let d = 0; d < 4; d++) assert.equal(back.table[i * 4 + d], ((128 + i * 3 - d * 7 + 256) % 256) - 128);
assert.throws(() => buildMeaningFile(onnx, JSON.stringify({ model: { type: "BPE", vocab: {} } }), 4));
assert.throws(() => readMeaningFile(file.slice(0, file.length - 1)), /damaged/);
const model = StaticModel.fromFile(file);
const v = model.embed("собака лает");
assert.equal(v.length, 4);
assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-6);
assert.equal(model.embed("кошка"), null);

// Percentages: unrelated texts low, close ones high, never outside 0..100.
assert.equal(meaningPercent(0), 0);
assert.equal(meaningPercent(0.1), 0);
assert.equal(meaningPercent(0.25), 50);
assert.equal(meaningPercent(0.45), 90);
assert.equal(meaningPercent(0.9), 100);
assert.ok(meaningPercent(0.2) > 0 && meaningPercent(0.2) < 50);

// Search by meaning with a model that knows a few ideas: dogs, food, search.
const ideas = [
	["собак", "пес", "пёс", "лает", "лай", "щен", "dog", "puppy"],
	["еда", "еды", "питан", "съеден", "ужин", "food", "meal"],
	["поиск", "search", "find", "index"],
	["сон", "спать", "sleep"],
];
const fake = {
	dims: ideas.length,
	embed(text) {
		const v = new Float32Array(ideas.length);
		for (const w of text.toLowerCase().split(/[^\p{L}]+/u)) ideas.forEach((list, i) => list.some((x) => w.startsWith(x)) && (v[i] += 1));
		const n = Math.hypot(...v);
		return n ? v.map((x) => x / n) : null;
	},
};
const e = new Engine();
const note = (path, content, extra = {}) => e.addNote({ path, title: path.split("/").pop().replace(/\.md$/, ""), aliases: [], tags: [], props: {}, content, ...extra });
note("Заметки/Собаки.md", "Про ошейники написано в карточке.\n\nСобака лает, когда скучно.");
note("Проекты/WellBe.md", "# WellBe\nПитание и сон.\n\n## Еда\nВвод съеденного свободным текстом.\n\n```\nеда собака\n```", { tags: ["#wellbe"] });
note("Заметки/Search.md", "Notes about searching and indexes.\n\nThe search engine ranks notes.");
note("Заметки/Код.md", "Номер заказа XJ-42 и трекер.");
const opts = { meaning: true };

// Without a model the switch changes nothing.
assert.deepEqual(e.search("пёс", opts).results, []);
e.setMeaning(fake);
assert.ok(e.hasMeaning);
assert.deepEqual(e.meaningProgress, { done: 0, all: e.meaningProgress.all });
assert.ok(e.meaningProgress.all > 0);
assert.equal(e.embedPending(), false);
const progress = e.meaningProgress;
assert.equal(progress.done + 0, progress.all - (progress.all - progress.done));

// "пёс" is in no note, yet the note about a dog is found, with how close it is.
let r = e.search("пёс", opts);
assert.equal(r.results[0]?.path, "Заметки/Собаки.md");
assert.ok(r.results[0].meaning >= MEANING_MIN && r.results[0].meaning <= 100);
assert.ok(!r.results.some((x) => x.path === "Заметки/Search.md"));
// Code blocks are not read by meaning: "еда собака" in WellBe's code does not make it a dog note.
assert.ok(!r.results.some((x) => x.path === "Проекты/WellBe.md"));
// Another language: "food" finds the Russian note about food, in section view the section "Еда" or the opening.
r = e.search("meal", { ...opts, granularity: "section" });
assert.equal(r.results[0]?.path, "Проекты/WellBe.md");
// Conditions work as in the search by words.
assert.deepEqual(e.search("food path:Заметки", opts).results, []);
assert.deepEqual(e.search("dog -ошейник", opts).results.map((x) => x.path), []);
assert.deepEqual(e.search("dog -ошейник", { ...opts, granularity: "block" }).results.map((x) => x.path), ["Заметки/Собаки.md"]);
assert.ok(e.search("sleep tag:wellbe", opts).results.length === 1);
// OR: each alternative by meaning, the closest score kept.
r = e.search("puppy OR search", opts);
assert.deepEqual(r.results.map((x) => x.path).sort(), ["Заметки/Search.md", "Заметки/Собаки.md"]);
// A query the model does not know at all: the search by words answers.
r = e.search("XJ", opts);
assert.equal(r.results[0]?.path, "Заметки/Код.md");
assert.equal(r.results[0].meaning, undefined);
// The query's words are marked where they stand.
r = e.search("собака", { ...opts, granularity: "block" });
assert.ok(r.results[0].keys.length > 0);
assert.ok(r.results[0].snippets[0].parts.some((p) => p.hit));
// A part with every word of the query stands at least fairly close, even when the model sees no idea in it.
r = e.search("собака трекер", opts);
assert.ok(r.results.some((x) => x.path === "Заметки/Собаки.md"));

// New and removed notes follow.
note("Заметки/Щенок.md", "Щенок спит весь день.");
assert.ok(e.meaningProgress.all > e.meaningProgress.done);
e.embedPending();
assert.ok(e.search("пёс", opts).results.some((x) => x.path === "Заметки/Щенок.md"));
e.removeNote("Заметки/Щенок.md");
assert.ok(!e.search("пёс", opts).results.some((x) => x.path === "Заметки/Щенок.md"));
// The model taken away: plain search again.
e.setMeaning(null);
assert.deepEqual(e.search("пёс", opts).results, []);
assert.deepEqual(e.meaningProgress, { done: 0, all: 0 });

console.log("meaning 1.2.0: ok");

// 1.3.0: a model that runs elsewhere (the precise one, in a worker) is fed with the texts' vectors.
{
	const fed = new Engine();
	fed.addNote({ path: "Собака.md", title: "Собака", aliases: [], tags: [], props: {}, content: "Собака лает во дворе." });
	fed.addNote({ path: "Кот.md", title: "Кот", aliases: [], tags: [], props: {}, content: "Кот спит на диване." });
	// Two directions: "dog" things and "cat" things.
	const dir = (t) => (/собак|пес|пёс|лает/i.test(t) ? new Float32Array([1, 0]) : new Float32Array([0, 1]));
	fed.setMeaning({ dims: 2, partText: (about, text) => `${about}\n${text}` });
	assert.equal(fed.embedPending(), false, "nothing is read here");
	const todo = fed.pendingTexts(100);
	assert.ok(todo.length >= 2);
	assert.ok(todo.some((x) => x.text.startsWith("Собака") && x.text.includes("лает")), "a part is read with what the note is about");
	fed.putVectors(todo.map((x) => [x.id, quantize(dir(x.text))]));
	assert.deepEqual(fed.meaningProgress, { done: todo.length, all: todo.length });
	assert.deepEqual(fed.meaningQueries("пёс OR кошка"), ["пес", "кошка"]);
	const queryVectors = new Map([["пес", new Float32Array([1, 0])]]);
	const r = fed.search("пёс", { meaning: true, granularity: "section", queryVectors });
	assert.equal(r.results[0]?.path, "Собака.md");
	assert.equal(r.results.some((x) => x.path === "Кот.md"), false);
	// Without the query's vector the search by words answers.
	assert.deepEqual(fed.search("пёс", { meaning: true }).results, []);
	// A block changed meanwhile is left as it is.
	const more = fed.pendingTexts(10);
	assert.deepEqual(more, []);
	fed.putVectors([[999, quantize(new Float32Array([1, 0]))]]);
	assert.equal(fed.meaningProgress.done, todo.length);
}

// A model that reads sections whole: one text per section, with the note's title and the headings above it.
{
	const e = new Engine();
	const content = "Вступление про двор.\n\n# Оплата\n\n## Карты\n\nПервый абзац про ЮKassa.\n\nВторой абзац про чеки.\n\n```\nкод\n```\n\n# Прочее\n\nКот спит.";
	e.addNote({ path: "Сайт.md", title: "Сайт", aliases: [], tags: [], props: {}, content });
	e.setMeaning({ dims: 2, bySection: true, partText: (about, text) => `${about}\n${text}` });
	const todo = e.pendingTexts(100);
	const texts = todo.map((x) => x.text);
	assert.ok(texts.includes("Сайт\nВступление про двор."), texts.join(" | "));
	assert.ok(texts.includes("Сайт — Оплата › Карты\nПервый абзац про ЮKassa.\nВторой абзац про чеки."), texts.join(" | "));
	assert.ok(texts.some((t) => t.startsWith("Сайт — Прочее\nКот спит")), texts.join(" | "));
	assert.ok(!texts.some((t) => t.includes("код")), "code is not read");
	assert.equal(new Set(texts).size, texts.length, "one text per section");
	const pay = (t) => (/ЮKassa/.test(t) ? new Float32Array([1, 0]) : new Float32Array([0, 1]));
	e.putVectors(todo.map((x) => [x.id, quantize(pay(x.text))]));
	assert.deepEqual(e.meaningProgress, { done: todo.length, all: todo.length });
	const queryVectors = new Map([["оплата картой", new Float32Array([1, 0])]]);
	const sec = e.search("оплата картой", { meaning: true, granularity: "section", queryVectors, wordsWeight: { all: 0, some: 0 } }).results;
	assert.equal(sec[0]?.heading, "Карты", JSON.stringify(sec.map((r) => r.heading)));
	// In block view both paragraphs of the section stand as close as the section.
	const blocks = e.search("оплата картой", { meaning: true, granularity: "block", queryVectors, wordsWeight: { all: 0, some: 0 } }).results;
	const close = blocks.filter((r) => r.meaning !== undefined && r.meaning >= 90).map((r) => r.snippet ?? r.heading);
	assert.ok(close.length >= 2, JSON.stringify(blocks.map((r) => [r.heading, r.meaning])));
	// By meaning alone the results stand in the order of their percent, and the response says words were not counted.
	const alone = e.search("оплата картой", { meaning: true, granularity: "section", queryVectors, wordsWeight: { all: 0, some: 0 } });
	assert.equal(alone.withWords, false);
	const pcts = alone.results.map((r) => r.meaning ?? 0);
	assert.deepEqual(pcts, [...pcts].sort((a, b) => b - a), JSON.stringify(pcts));
	assert.equal(e.search("оплата картой", { meaning: true, granularity: "section", queryVectors, wordsWeight: { all: 1, some: 1 } }).withWords, true);
}

// Vectors kept on disk by the hash of the text; a cache of another model or size is not taken.
{
	assert.equal(textKey("собака"), textKey("собака"));
	assert.notEqual(textKey("собака"), textKey("собаки"));
	assert.ok(Number.isSafeInteger(textKey("x".repeat(5000))));
	const c = new VectorCache("m", 3);
	c.set("a", new Int8Array([1, 2, 3]));
	c.set("b", new Int8Array([-1, -2, -3]));
	const bytes = c.toBytes();
	assert.equal(c.dirty, false);
	// Inside a larger buffer, as Node reads small files.
	const big = new Uint8Array(bytes.length + 10);
	big.set(bytes, 7);
	const back = VectorCache.fromBytes("m", 3, big.subarray(7, 7 + bytes.length));
	assert.deepEqual([...back.get("a")], [1, 2, 3]);
	assert.deepEqual([...back.get("b")], [-1, -2, -3]);
	assert.equal(back.get("c"), undefined);
	assert.equal(VectorCache.fromBytes("other", 3, bytes).size, 0);
	assert.equal(VectorCache.fromBytes("m", 4, bytes).size, 0);
	assert.equal(VectorCache.fromBytes("m", 3, new Uint8Array([1, 2, 3])).size, 0);
	// Texts not asked for since reading are forgotten when pruned.
	back.prune();
	assert.equal(back.size, 2);
	const again = VectorCache.fromBytes("m", 3, bytes);
	again.get("a");
	again.prune();
	assert.equal(again.size, 1);
	assert.equal(again.dirty, true);
}

console.log("meaning 1.3.0: ok");

// 1.7.0: what an index says a note is ("- [[Note]] — what it is") is read with the note's title.
{
	const e = new Engine();
	const index = "# Указатель\n\n- [[Экспорт бесед Claude]] — выгрузка бесед с другого аккаунта и карта «беседа → проект».\n- [[Кот]] — кот.\n";
	e.addNote({ path: "wiki/Экспорт бесед Claude.md", title: "Экспорт бесед Claude", aliases: [], tags: [], props: {}, content: "# Как\n\nФайл conversations.json." });
	e.setMeaning({ dims: 2, bySection: true, partText: (about, text) => `${about}\n${text}` });
	const before = e.pendingTexts(100).map((x) => x.text);
	assert.ok(!before.some((t) => t.includes("выгрузка")), before.join(" | "));
	e.putVectors(e.pendingTexts(100).map((x) => [x.id, quantize(new Float32Array([0, 1]))]));
	// The index comes later: the note's own block is read again, with what the index says.
	e.addNote({ path: "index.md", title: "index", aliases: [], tags: [], props: {}, content: index });
	const texts = e.pendingTexts(100).map((x) => x.text);
	assert.ok(texts.includes("Экспорт бесед Claude. выгрузка бесед с другого аккаунта и карта «беседа → проект»."), texts.join(" | "));
	assert.ok(!texts.some((t) => t.startsWith("Экспорт бесед Claude — ") || t.startsWith("Экспорт бесед Claude\nФайл") ), "its sections are not read again");
	assert.ok(!texts.some((t) => t.startsWith("Кот")), "two words say too little; no note Кот anyway");
	// The note is found by what the index says, by meaning.
	// The index's own long section is read too; here it stands for a part about many notes, not close to the query.
	const say = (t) => (/^Экспорт бесед Claude\. выгрузк/.test(t) ? new Float32Array([1, 0]) : new Float32Array([0, 1]));
	e.putVectors(e.pendingTexts(100).map((x) => [x.id, quantize(say(x.text))]));
	const queryVectors = new Map([["как сохранить переписку", new Float32Array([1, 0])]]);
	const r = e.search("как сохранить переписку", { meaning: true, granularity: "section", queryVectors, wordsWeight: { all: 0, some: 0 } });
	assert.equal(r.results[0]?.path, "wiki/Экспорт бесед Claude.md", JSON.stringify(r.results.map((x) => x.path)));
	// Saved and loaded: the same text.
	const copy = new Engine();
	assert.ok(copy.importState(JSON.parse(JSON.stringify(e.exportState()))));
	copy.setMeaning({ dims: 2, bySection: true, partText: (about, text) => `${about}\n${text}` });
	assert.ok(copy.pendingTexts(100).some((x) => x.text.includes("выгрузка бесед")));
	// The index line is gone: the note's own block is no longer read.
	e.addNote({ path: "index.md", title: "index", aliases: [], tags: [], props: {}, content: "# Указатель\n" });
	assert.ok(!e.pendingTexts(100).some((x) => x.text.includes("выгрузка")));
	e.removeNote("index.md");
	assert.equal(e.search("как сохранить переписку", { meaning: true, granularity: "section", queryVectors, wordsWeight: { all: 0, some: 0 } }).results[0]?.path ?? null, null);
}

console.log("meaning 1.7.0: ok");
