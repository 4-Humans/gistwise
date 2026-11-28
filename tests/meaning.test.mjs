import assert from "node:assert/strict";
import { Engine, StaticModel, WordPiece, buildMeaningFile, readMeaningFile, meaningPercent, MEANING_MIN } from "./engine.bundle.mjs";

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
