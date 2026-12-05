// Systems without Intl.Segmenter (old phones): Chinese and Japanese are split sign by sign, so words are still found.
import assert from "node:assert/strict";

delete Intl.Segmenter;
const { Engine, tokenize } = await import("./engine.bundle.mjs");

assert.deepEqual(tokenize("Obsidian保管庫").map((t) => [t.word, t.start, t.end]), [["obsidian", 0, 8], ["保", 8, 9], ["管", 9, 10], ["庫", 10, 11]]);
const m = new Engine();
const add = (path, content) => m.addNote({ path, title: path.replace(/\.md$/, ""), aliases: [], tags: [], props: {}, content });
add("Biji.md", "我在笔记里搜索想法。");
add("Hozon.md", "このメモは保管庫に保存されています。");
add("Other.md", "今天天气很好。");
const found = (q) => m.search(q, { fuzzy: false, layout: false }).results.map((x) => x.path);
assert.deepEqual(found("笔记"), ["Biji.md"]);
assert.deepEqual(found("保管庫"), ["Hozon.md"]);
console.log("no segmenter: ok");
