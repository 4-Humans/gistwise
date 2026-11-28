import assert from "node:assert/strict";
import { parseQuery, queryParts, addPart, removePart, togglePart } from "./engine.bundle.mjs";

const q = parseQuery('ошейник "умный трекер" -кошка path:Проекты tag:#nimbus [статус:готово] [автор] file:Nimbus');
assert.deepEqual(q.terms, ["ошейник"]);
assert.deepEqual(q.phrases, ["умный трекер"]);
assert.deepEqual(q.excludes, ["кошка"]);
assert.deepEqual(q.paths, ["проекты"]);
assert.deepEqual(q.tags, ["nimbus"]);
assert.deepEqual(q.props, [{ key: "статус", value: "готово" }, { key: "автор" }]);
assert.deepEqual(q.files, ["nimbus"]);
assert.equal(q.partialLast, false);

assert.equal(parseQuery("ошей").partialLast, true);
assert.equal(parseQuery("ошей ").partialLast, false);
assert.deepEqual(parseQuery("Ёжик в тумане").terms, ["ежик", "в", "тумане"]);
assert.deepEqual(parseQuery('-"старый план" план').excludes, ["старый", "план"]);
console.log("query: ok");

// 0.7.0: a minus turns an operator around, quotes allow spaces.
const n = parseQuery('план -path:Архив -tag:#старое -[статус:готово] -file:черновик path:"Мои проекты" tag:"#идеи"');
assert.deepEqual(n.terms, ["план"]);
assert.deepEqual(n.notPaths, ["архив"]);
assert.deepEqual(n.notTags, ["старое"]);
assert.deepEqual(n.notProps, [{ key: "статус", value: "готово" }]);
assert.deepEqual(n.notFiles, ["черновик"]);
assert.deepEqual(n.paths, ["мои проекты"]);
assert.deepEqual(n.tags, ["идеи"]);
assert.deepEqual(n.excludes, []);

const parts = queryParts('ошейник path:"Мои проекты" -tag:old');
assert.deepEqual(parts.map((p) => [p.kind, p.neg, p.value]), [["word", false, "ошейник"], ["path", false, "Мои проекты"], ["tag", true, "old"]]);
assert.equal(removePart('ошейник path:"Мои проекты" -tag:old', parts[1]), "ошейник -tag:old");
assert.equal(togglePart('ошейник path:"Мои проекты" -tag:old', parts[2]), 'ошейник path:"Мои проекты" tag:#old');
assert.equal(togglePart("a path:x", queryParts("a path:x")[1]), "a -path:x");
assert.equal(addPart("ошейник", { kind: "path", neg: false, value: "Мои проекты" }), 'ошейник path:"Мои проекты" ');
assert.equal(addPart("", { kind: "tag", neg: false, value: "идея" }), "tag:#идея ");
assert.equal(addPart("x ", { kind: "prop", neg: false, key: "status", value: "" }), "x [status] ");
assert.equal(addPart("x", { kind: "prop", neg: true, key: "status", value: "done" }), "x -[status:done] ");
assert.equal(addPart("x", { kind: "phrase", neg: false, value: "умный трекер" }), 'x "умный трекер" ');
assert.equal(addPart("x", { kind: "word", neg: true, value: "кошка" }), "x -кошка ");
// What the builder writes reads back the same.
for (const p of [
	{ kind: "path", neg: true, value: "Мои проекты/2026" },
	{ kind: "file", neg: false, value: "План на год" },
	{ kind: "prop", neg: false, key: "type", value: "card" },
]) {
	const back = queryParts(addPart("", p))[0];
	assert.deepEqual([back.kind, back.neg, back.value, back.key], [p.kind, p.neg, p.value, p.key]);
}
console.log("query 0.7.0: ok");

// 1.1.0: OR and brackets, as in Obsidian's own search.
{
	const { parseAlternatives: alts, addOr, removeGroup, hasJoins, MAX_BRANCHES } = await import("./engine.bundle.mjs");
	const show = (input) => alts(input).map((q) => [...q.terms, ...q.excludes.map((x) => "-" + x), ...q.tags.map((x) => "#" + x), ...q.paths.map((x) => "path:" + x), ...q.notPaths.map((x) => "-path:" + x)].join(" "));
	assert.deepEqual(show("ошейник трекер"), ["ошейник трекер"], "no OR: one alternative");
	assert.deepEqual(show("ошейник OR трекер"), ["ошейник", "трекер"]);
	assert.deepEqual(show("умный ошейник OR трекер gps"), ["умный ошейник", "трекер gps"], "side by side binds before OR");
	assert.deepEqual(show("(ошейник OR трекер) gps"), ["ошейник gps", "трекер gps"]);
	assert.deepEqual(show("(path:Работа OR path:Наука) -tag:архив план"), ["план path:работа", "план path:наука"], "filters in brackets");
	assert.deepEqual(alts("(path:Работа OR path:Наука) -tag:архив план").map((q) => q.notTags), [["архив"], ["архив"]]);
	assert.deepEqual(show("-(ошейник OR трекер) gps"), ["gps -ошейник -трекер"], "a minus before a group of alternatives leaves out each of them");
	assert.deepEqual(show("-(старый план) план"), ["план -старый", "план -план"], "a minus before a group: any of its words left out");
	assert.deepEqual(show("((а OR б) в) OR г"), ["а в", "б в", "г"], "nested brackets");
	assert.deepEqual(show("(ошейник OR трекер"), ["ошейник", "трекер"], "a group still being typed");
	assert.deepEqual(show("OR ошейник OR OR трекер OR"), ["ошейник", "трекер"], "empty alternatives are skipped");
	assert.deepEqual(show("or ошейник"), ["or ошейник"], "only OR in capitals joins, like in Obsidian");
	assert.deepEqual(show('"OR" ошейник'), ["ошейник"], "a quoted OR is a phrase");
	assert.deepEqual(alts('"OR" ошейник')[0].phrases, ["or"]);
	assert.equal(alts("(a OR b) (c OR d) (e OR f) (g OR h) (i OR j) (k OR l)").length, MAX_BRANCHES, "alternatives multiply, within a limit");
	// The last word is still being typed only in the alternatives that end with it.
	assert.deepEqual(alts("ошейник OR тре").map((q) => q.partialLast), [false, true]);
	assert.deepEqual(alts("(ошейник OR тре)").map((q) => q.partialLast), [false, false]);
	// A closing bracket with no group open stays in the word, so names with brackets keep working.
	assert.deepEqual(queryParts("file:План(1)").map((p) => [p.kind, p.value]), [["file", "План(1)"]]);
	assert.deepEqual(queryParts("(file:План)").map((p) => p.kind), ["open", "file", "close"]);
	assert.deepEqual(queryParts("-(a OR b)").map((p) => [p.kind, p.neg]), [["open", true], ["word", false], ["or", false], ["word", false], ["close", false]]);
	assert.deepEqual(queryParts('("умный трекер")').map((p) => p.kind), ["open", "phrase", "close"]);
	assert.deepEqual(queryParts("(tag:a))").map((p) => [p.kind, p.value]), [["open", ""], ["tag", "a)"], ["close", ""]], "one bracket closes one group, the other stays in the value");
	assert.equal(hasJoins("a b"), false);
	assert.equal(hasJoins("a OR b"), true);
	// The builder writes OR and brackets the same way they are read.
	assert.equal(addOr("ошейник"), "ошейник OR ");
	assert.equal(addOr("  "), "");
	const g = queryParts("план (a OR b) gps");
	assert.equal(removeGroup("план (a OR b) gps", g[1]), "план gps");
	assert.equal(togglePart("план (a OR b) gps", g[1]), "план -(a OR b) gps");
	assert.equal(removePart("a OR b", queryParts("a OR b")[1]), "a b");
	assert.equal(addPart("", { kind: "path", neg: false, value: "Проекты (2026)" }), 'path:"Проекты (2026)" ', "brackets in a value are quoted");
	assert.equal(addPart("", { kind: "file", neg: false, value: "План(1)" }), 'file:"План(1)" ');
	console.log("query 1.1.0: ok");
}
