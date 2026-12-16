import assert from "node:assert/strict";
import { QueryHistory, placeBox, openBox, anchorOf, readAnchor, ALL, allProfile, findProfile, makeProfile, parseTags, readProfiles, searchOptions, uniqueName, EMPHASIS } from "./ui.bundle.mjs";

let saved = null;
const h = new QueryHistory(["b", "a", "b", "", 5], 3, (x) => (saved = [...x]));
assert.deepEqual([...h.list], ["b", "a"], "cleans repeats, empties and non-strings");
h.push("  c ");
assert.deepEqual(saved, ["c", "b", "a"]);
h.push("a");
assert.deepEqual([...h.list], ["a", "c", "b"], "a repeat moves to the front");
h.push("d");
assert.deepEqual([...h.list], ["d", "a", "c"], "keeps at most max");

// Back and forward like a browser, the typed text comes back at the end.
assert.equal(h.canForward, false);
assert.equal(h.back("typed"), "d");
assert.equal(h.back("ignored"), "a");
assert.equal(h.back(""), "c");
assert.equal(h.canBack, false);
assert.equal(h.back(""), null);
assert.equal(h.forward(), "a");
assert.equal(h.forward(), "d");
assert.equal(h.forward(), "typed");
assert.equal(h.canForward, false);
h.back("x");
h.typed();
assert.equal(h.canForward, false, "typing starts again from the field");

const old = h.clear();
assert.deepEqual(old, ["d", "a", "c"]);
assert.equal(h.size, 0);
assert.deepEqual(saved, []);
h.push("e");
h.restore(old);
assert.deepEqual([...h.list], ["d", "a", "c"], "restore puts the old ones back first, within max");
// Queries looked at without opening a result: kept, refined while typing on, never the half-typed pieces.
const k = new QueryHistory(["dog"], 5);
k.remember("сон");
k.remember("Сон и свет");
assert.deepEqual([...k.list], ["Сон и свет", "dog"], "typing on refines the kept query");
k.remember("сон и");
assert.deepEqual([...k.list], ["Сон и свет", "dog"], "erasing back keeps the longer query");
k.remember("собака скучает");
assert.deepEqual([...k.list], ["собака скучает", "Сон и свет", "dog"], "another query is a new entry");
k.push("собака скучает и спит");
k.remember("собака скучает и спит долго");
assert.deepEqual([...k.list], ["собака скучает и спит долго", "собака скучает и спит", "Сон и свет", "dog"], "an opened query is never replaced");
k.remember("Собака скучает и спит долго");
assert.equal(k.size, 4, "the newest query again changes nothing");
k.push("x y");
k.remember("x y");
k.remember("x y z");
assert.equal(k.list[1], "x y", "an opened query stays when the same query is kept after it");
k.back("");
k.remember("dog");
assert.equal(k.list[0], "x y z", "stepping through the history saves nothing");
k.typed();
k.remember("   ");
assert.equal(k.size, 5, "empty queries are not kept");

h.setMax(0);
assert.equal(h.size, 0, "switched off keeps nothing");
h.push("f");
assert.equal(h.size, 0);

// Placement.
const view = { w: 1600, h: 900 };
let b = placeBox({ cx: 0.5, top: 0.1 }, 360, 48, view);
assert.deepEqual(b, { left: 620, top: 90, room: 802 });
b = placeBox({ cx: 0.99, top: 0.99 }, 760, 48, view);
assert.equal(b.left, 1600 - 760 - 8, "kept inside on the right");
assert.equal(b.top, 900 - 48 - 8, "the field stays in reach at the bottom");
b = placeBox({ cx: 0, top: 0 }, 360, 48, view);
assert.equal(b.left, 8);
b = placeBox({ cx: 0.5, top: 0 }, 2000, 48, view);
assert.equal(b.left, 8, "wider than the window: from the left margin");
const a = anchorOf(620, 90, 360, view);
assert.deepEqual(a, { cx: 0.5, top: 0.1 });
// The same middle when the width changes: the panel grows to both sides.
assert.equal(placeBox(a, 760, 48, view).left, 420);
assert.equal(readAnchor(null), null);
assert.equal(readAnchor({ cx: "1", top: 0 }), null);
assert.deepEqual(readAnchor({ cx: 2, top: -1 }), { cx: 1, top: 0 });

// The open panel on a computer: shown higher only when there is not room for it below the field (1.6.2).
const pc = { w: 1536, h: 912 };
let o = openBox({ cx: 0.75, top: 847 / 912 }, 760, 48, 360, pc);
assert.deepEqual([o.top, o.room, o.raised], [912 - 8 - 360, 360, true], "at the window's bottom: raised just enough for the open panel");
assert.equal(o.left, placeBox({ cx: 0.75, top: 847 / 912 }, 760, 48, pc).left, "raised, not moved sideways");
o = openBox({ cx: 0.5, top: 0.4 }, 760, 48, 360, pc);
assert.equal(o.raised, false, "room enough in the middle: at its place");
assert.equal(o.top, Math.round(0.4 * 912));
o = openBox({ cx: 0.5, top: 0 }, 760, 48, 360, pc);
assert.deepEqual([o.top, o.raised], [0, false], "at the top: at its place");
o = openBox({ cx: 0.5, top: 0.9 }, 760, 48, 360, { w: 800, h: 300 });
assert.deepEqual([o.top, o.room, o.raised], [8, 284, true], "a low window: all the window has, below the top margin");
o = openBox({ cx: 0.5, top: 0.9 }, 760, 48, 360, { w: 800, h: 50 });
assert.equal(o.room >= 48, true, "never less than the field's row");
assert.equal(o.top >= 0, true, "never past the window's top");

// Profiles: what reaches the engine, names, finding by name, reading saved data.
{
	const base = { granularity: "note", limit: 50, fuzzy: true, layout: true, exclude: ["Архив"], weights: { title: 5, alias: 4, heading: 3, tag: 3, prop: 2, path: 1, body: 1 } };
	const all = allProfile(base, "Всё");
	assert.equal(all.id, ALL);
	let o = searchOptions(all, base);
	assert.deepEqual([o.include, o.tags, o.exclude], [[], [], ["архив"]]);
	const p = makeProfile([], { ...all, scope: "only", folders: ["Проекты/", "Работа/Клиенты"], tags: ["#Новости"], emphasis: "titles", granularity: "section" }, "Проекты", "Всё");
	o = searchOptions(p, base);
	assert.deepEqual(o.include, ["проекты", "работа/клиенты"]);
	assert.deepEqual(o.tags, ["новости"]);
	assert.deepEqual(o.exclude, ["архив"], "folders left out in the settings stay out");
	assert.equal(o.weights.title, EMPHASIS.titles.title);
	assert.equal(o.granularity, "section");
	const ex = searchOptions({ ...p, scope: "except" }, base);
	assert.deepEqual([ex.include, ex.exclude], [[], ["архив", "проекты", "работа/клиенты"]]);
	assert.notEqual(p.id, ALL);
	assert.equal(uniqueName([p], "проекты", "Всё"), "проекты 2");
	assert.equal(uniqueName([p], "Всё", "Всё"), "Всё 2");
	assert.equal(findProfile([all, p], "ПРОЕКТЫ"), p);
	assert.equal(findProfile([all, p], p.id), p);
	assert.deepEqual(parseTags("#a, b  #a\n#c/d"), ["a", "b", "c/d"]);
	const read = readProfiles([{ id: "all", name: " X ", scope: "nope", limit: 9999, weights: { title: "x", body: 3 } }, { name: "" }, 5, { id: "q", name: "Y", tags: ["#t"] }], base);
	assert.equal(read.length, 2, "broken entries without a name are dropped");
	assert.notEqual(read[0].id, "all", "the id of All is never taken");
	assert.deepEqual([read[0].name, read[0].scope, read[0].limit, read[0].weights.title, read[0].weights.body], ["X", "all", 500, 5, 3]);
	assert.deepEqual(read[1].tags, ["t"]);
	assert.deepEqual(readProfiles(null, base), []);
}

console.log("ui tests passed");
