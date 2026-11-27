import assert from "node:assert/strict";
import { fold, tokenize, stem, stemRu, switchLayout, estimateTokens } from "./engine.bundle.mjs";

// Folding: lower case, "ё" as "е", accents gone from Latin letters only.
assert.equal(fold("Ёлка"), "елка");
assert.equal(fold("Café Naïve"), "cafe naive");
assert.equal(fold("Йод"), "йод");

// Words with their places.
assert.deepEqual(tokenize("Ошейник-трекер, v2!").map((t) => [t.word, t.start, t.end]), [["ошейник", 0, 7], ["трекер", 8, 14], ["v2", 16, 18]]);

// Russian word forms meet in one stem.
for (const group of [
	["ошейник", "ошейника", "ошейниками", "ошейнику"],
	["поиск", "поиска", "поиском", "поиске"],
	["собака", "собаки", "собакой", "собак"],
	["красивая", "красивый", "красивыми"],
	["заметка", "заметки", "заметкам"],
]) {
	const stems = new Set(group.map((w) => stemRu(w)));
	assert.equal(stems.size, 1, group.join(", ") + " → " + [...stems].join(", "));
}
// English too.
assert.equal(stem("searching"), stem("search"));
assert.equal(stem("notes"), stem("note"));
// Short words and numbers stay.
assert.equal(stem("v2"), "v2");
assert.equal(stem("ии"), "ии");

// Wrong keyboard layout.
assert.equal(switchLayout("jitqybr"), "ошейник");
assert.equal(switchLayout("ыуфкср"), "search");
assert.equal(switchLayout("Ghbdtn"), "Привет");
assert.equal(switchLayout("мир hello"), null);

assert.equal(estimateTokens("abcdefgh"), 2);
assert.equal(estimateTokens("привет"), 2);
console.log("text: ok");
