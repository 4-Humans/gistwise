import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { DiskVault, noteFromText, searchAnswer, searchWithModel, readAnswer, outlineAnswer, profilesAnswer, estimateTokens, handle, mcpTools, agentInstructions, withAgentSection, AGENT_START, AGENT_END } from "./agent.bundle.mjs";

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
// 1.1.0: OR and brackets in the tool too.
s = searchAnswer(v, { query: "(кошек OR $189) -path:Проекты", budget: 400 });
assert.match(s, /Кошки\.md/);
assert.match(s, /Ошейник\.md/);
assert.match(searchAnswer(v, { query: "жираф OR слон" }), /^Nothing found/);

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

// The section for CLAUDE.md / AGENTS.md: added at the end, replaced in place, the person's own text kept.
const sec = agentInstructions('node "/v/.obsidian/plugins/gistwise/gistwise.mjs"', "en");
assert.doesNotMatch(sec, /--vault/, "the tool finds its own vault");
assert.match(agentInstructions("node x", "ru", "/v"), /search "слова" --vault "\/v"/);
assert.equal(withAgentSection("", "A"), `${AGENT_START}\nA\n${AGENT_END}\n`);
const mine = "# My rules\nBe brief.\n";
const once = withAgentSection(mine, "A");
assert.ok(once.startsWith("# My rules\nBe brief.\n\n" + AGENT_START));
const twice = withAgentSection(once + "\nMore of mine.\n", "B");
assert.equal(twice.split(AGENT_START).length, 2, "one section only");
assert.match(twice, /\nB\n/);
assert.doesNotMatch(twice, /\nA\n/);
assert.match(twice, /More of mine\./);

// MCP: the handshake, the tool list and a call, answered as the protocol asks.
const tl = mcpTools(pv);
const call = (m) => handle(pv, "1.0.0", tl, { jsonrpc: "2.0", ...m });
assert.equal(call({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }).result.protocolVersion, "2025-06-18");
assert.equal(call({ id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }).result.protocolVersion, "2025-11-25");
assert.equal(call({ method: "notifications/initialized" }), null, "notifications get no reply");
assert.deepEqual(call({ id: 3, method: "tools/list" }).result.tools.map((t) => t.name), ["search", "profiles", "read", "outline"]);
const hit = call({ id: 4, method: "tools/call", params: { name: "search", arguments: { query: "ошейник", profile: "вики" } } });
assert.equal(hit.id, 4);
assert.match(hit.result.content[0].text, /wiki\/Ошейник\.md/);
assert.equal(call({ id: 5, method: "tools/call", params: { name: "read", arguments: {} } }).error.code, -32602);
assert.equal(call({ id: 6, method: "tools/call", params: { name: "nope", arguments: {} } }).error.code, -32602);
assert.equal(call({ id: 7, method: "nope" }).error.code, -32601);
assert.deepEqual(call({ id: 8, method: "ping" }).result, {});

// The built tool over real stdio, as an agent runs it.
const built = new URL("../dist/gistwise.mjs", import.meta.url);
if (existsSync(built)) {
	const lines = [
		{ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "0" } } },
		{ jsonrpc: "2.0", method: "notifications/initialized" },
		{ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "outline", arguments: {} } },
	];
	const run = spawnSync(process.execPath, [fileURLToPath(built), "mcp", "--vault", root], { input: lines.map((l) => JSON.stringify(l)).join("\n") + "\nnot json\n", encoding: "utf8", timeout: 20000 });
	assert.equal(run.status, 0, run.stderr);
	const out = run.stdout.trim().split("\n").map((l) => JSON.parse(l));
	assert.equal(out.length, 3);
	assert.equal(out[0].result.serverInfo.name, "gistwise");
	assert.match(out[1].result.content[0].text, /^Vault: 4 notes/);
	assert.equal(out[2].error.code, -32700);
}

// 1.2.0: search by meaning with the model the plugin downloaded into its folder.
{
	const mroot = mkdtempSync(join(tmpdir(), "gwm-"));
	const plug = join(mroot, ".obsidian", "plugins", "gistwise");
	mkdirSync(plug, { recursive: true });
	writeFileSync(join(plug, "data.json"), "{}");
	writeFileSync(join(mroot, "Собака.md"), "Собака лает во дворе.");
	writeFileSync(join(mroot, "Кот.md"), "Кот спит на диване.");
	const mv = new DiskVault(mroot, 0, null);
	mv.refresh(true);
	// Without the model: words, with a note on how to get it.
	let m = searchAnswer(mv, { query: "пес", meaning: true });
	assert.match(m, /^Nothing found[\s\S]*downloads it once/);
	// A tiny model file: "собака" and "пес" mean the same, "кот" another thing.
	const vocab = ["[UNK]", "собака", "пес", "кот", "лает"];
	const text = new TextEncoder().encode(vocab.join("\n"));
	const head = new Uint8Array(16);
	const dv = new DataView(head.buffer);
	dv.setUint32(0, 0x314d5747, true);
	dv.setUint32(4, 2, true);
	dv.setUint32(8, vocab.length, true);
	dv.setUint32(12, text.length, true);
	const table = new Int8Array([0, 0, 100, 0, 100, 0, 0, 100, 90, 10]);
	writeFileSync(join(plug, "meaning.bin"), Buffer.concat([head, text, new Uint8Array(table.buffer)]));
	m = searchAnswer(mv, { query: "пес", meaning: true });
	assert.match(m, /by meaning/);
	assert.match(m, /1\. Собака\.md L1 ~\d+t 100%/);
	assert.doesNotMatch(m, /Кот\.md/);
	// A new note is read by the model on the next search.
	writeFileSync(join(mroot, "Пес.md"), "Собака и пес.");
	mv.refresh(true);
	assert.match(searchAnswer(mv, { query: "пес", meaning: true }), /Пес\.md/);
	// Over MCP too.
	const tool = mcpTools(mv).find((t) => t.name === "search");
	assert.match(tool.run({ query: "собака", meaning: true }), /by meaning/);
}

// 1.3.0: the precise model, as the plugin keeps it: ONNX model, tokenizer and ONNX Runtime's WebAssembly; a tiny model here.
{
	const wasm = new URL("../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", import.meta.url);
	const proot = mkdtempSync(join(tmpdir(), "gwp-"));
	const dir = join(proot, ".obsidian", "plugins", "gistwise", "meaning-precise");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(proot, ".obsidian", "plugins", "gistwise", "data.json"), "{}");
	for (const f of ["model.onnx", "tokenizer.json", "tokenizer_config.json"]) copyFileSync(new URL(`./precise/${f}`, import.meta.url), join(dir, f));
	copyFileSync(wasm, join(dir, "ort.wasm"));
	writeFileSync(join(proot, "Собака.md"), "Собака грустит.");
	writeFileSync(join(proot, "Кот.md"), "Кот.");
	const cache = join(mkdtempSync(join(tmpdir(), "gwc-")), "index.json");
	const pv2 = new DiskVault(proot, 0, cache);
	pv2.refresh(true);
	assert.equal(pv2.model.kind, "precise");
	const seen = [];
	const p = await searchWithModel(pv2, { query: "питомец", meaning: true }, (done, all) => seen.push([done, all]));
	assert.match(p, /by meaning/);
	assert.match(p, /1\. Собака\.md/);
	assert.ok(seen.length > 0, "notes were read by the model");
	// The vectors are kept: a new run takes them from disk and reads only the query.
	assert.ok(existsSync(join(cache, "..", "index.vectors")));
	const again = new DiskVault(proot, 0, cache);
	again.refresh(true);
	const seen2 = [];
	assert.equal(await searchWithModel(again, { query: "питомец", meaning: true }, (d, a) => seen2.push([d, a])), p);
	assert.equal(seen2.length, 0);
	// --model fast without the fast model: none.
	assert.equal(new DiskVault(proot, 0, null, "fast").model, null);
}

console.log("agent: ok");
