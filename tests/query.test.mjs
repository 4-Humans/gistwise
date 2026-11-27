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
